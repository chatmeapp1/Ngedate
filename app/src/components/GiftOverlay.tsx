import { Ionicons } from '@expo/vector-icons';
import { Diamond } from '@/components/ui';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Linking, Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from '@/components/I18nText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlphaVideoEffect,
  DriveEffect,
  effectKind,
  GiftBanner,
  PopEffect,
  RiseEffect,
  SailEffect,
  VideoEffect,
  type BannerData,
  type GiftItem,
} from '@/components/GiftEffects';
import { useAuth } from '@/context/auth';
import { GiftIcon } from '@/components/GiftIcon';
import { alphaVideoView } from '../../modules/alpha-video';
import { compact, number } from '@/lib/format';
import { setGiftFxListener, type GiftFx } from '@/lib/giftFx';
import { colors } from '@/lib/theme';
import { createPortal } from 'react-dom';

const ND = true; // useNativeDriver
const COMBO_WINDOW_MS = 4500; // jeda maksimal antar gift agar dihitung combo

/**
 * Lapisan animasi gift di atas semua layar. Dipasang sekali di root layout.
 *  - Banner gift (kiri atas) dengan combo: langsung, bisa bertumpuk
 *  - Efek layar penuh: diputar satu per satu (antrean)
 */
export function GiftOverlay() {
  const { user: me } = useAuth();
  const myAvatar = useRef<string | null>(null);
  myAvatar.current = me?.avatarUrl ?? null;
  const insets = useSafeAreaInsets();
  const { width: winW, height: winH } = useWindowDimensions();
  const isMobileWeb = Platform.OS === 'web' && winW <= 900;
  const [queue, setQueue] = useState<GiftFx[]>([]);
  const [banners, setBanners] = useState<BannerData[]>([]);
  const [videoFailed, setVideoFailed] = useState<string[]>([]);

  useEffect(() => {
    setGiftFxListener((fx) => {
      if (fx.kind === 'gift') {
        const id = `${fx.from ?? 'me'}|${fx.giftId}`;
        const now = Date.now();
        setBanners((cur) => {
          const found = cur.find((b) => b.id === id && b.until > now);
          if (found) {
            return cur.map((b) => (b === found ? { ...b, count: b.count + fx.count, income: (b.income ?? 0) + (fx.hostIncome ?? 0), bump: b.bump + 1, until: now + COMBO_WINDOW_MS } : b));
          }
          const next: BannerData = {
            id,
            from: fx.from ?? 'Kamu',
            fromAvatar: fx.from ? fx.fromAvatar ?? null : myAvatar.current,
            name: fx.name,
            icon: fx.icon,
            imageUrl: fx.imageUrl,
            count: fx.count,
            income: fx.hostIncome ?? 0,
            bump: 0,
            until: now + COMBO_WINDOW_MS,
          };
          return [...cur.filter((b) => b.id !== id), next].slice(-3);
        });
      }
      if (fx.kind === 'gift' && fx.bannerOnly) return;
      setQueue((q) => {
        if (q.length > 20) return q;
        // Combo gift biasa: cukup banner, jangan menumpuk hujan terus-menerus
        if (fx.kind === 'gift' && !fx.luxury && !fx.videoUrl && q.length >= 2) return q;
        return [...q, fx];
      });
    });
    return () => setGiftFxListener(null);
  }, []);

  // Stabil, supaya animasi tidak diulang saat antrean bertambah
  const done = useCallback((key: string) => setQueue((q) => (q[0]?.key === key ? q.slice(1) : q)), []);
  const failVideo = useCallback((key: string) => setVideoFailed((v) => (v.includes(key) ? v : [...v, key])), []);
  const [alphaFailed, setAlphaFailed] = useState<string[]>([]);
  const failAlpha = useCallback((key: string) => setAlphaFailed((v) => (v.includes(key) ? v : [...v, key])), []);
  const bannerGone = useCallback(
    (id: string, until: number) => setBanners((cur) => cur.filter((b) => !(b.id === id && b.until === until))),
    []
  );

  const current = queue[0];
  // Video gift gagal dimuat: lewati saja (banner gift tetap tampil). Tidak ada efek pengganti yang memenuhi layar.
  // Web must not fall back to the opaque black-matte MP4 when an alpha video fails.
  // That fallback is exactly what creates a large black rectangle around the gift.
  const webAlphaFailed = Platform.OS === 'web' && !!current && current.kind === 'gift' && !!current.alphaUrl && !!current.alphaLayout && alphaFailed.includes(current.key);
  const skipCurrent = !!current && current.kind !== 'wa' && ((!!current.videoUrl && videoFailed.includes(current.key)) || webAlphaFailed);
  useEffect(() => {
    if (skipCurrent && current) done(current.key);
  }, [skipCurrent, current, done]);
  let effect = null;
  if (current && !skipCurrent) {
    if (current.kind === 'wa') effect = <WaCelebration key={current.key} fx={current} onDone={done} />;
    else if (current.alphaUrl && current.alphaLayout && alphaVideoView() && !alphaFailed.includes(current.key)) {
      effect = <AlphaVideoEffect key={current.key + ':a'} fx={current} onDone={done} onFail={failAlpha} />;
    } else if (current.videoUrl && !videoFailed.includes(current.key)) {
      effect = <VideoEffect key={current.key} fx={current} onDone={done} onFail={failVideo} />;
    } else {
      const kind = effectKind(current);
      if (kind === 'drive') effect = <DriveEffect key={current.key} fx={current} onDone={done} />;
      else if (kind === 'sail') effect = <SailEffect key={current.key} fx={current} onDone={done} />;
      else if (kind === 'rise') effect = <RiseEffect key={current.key} fx={current} onDone={done} />;
      else if (kind === 'luxury') effect = <LuxuryGift key={current.key} fx={current} onDone={done} />;
      else effect = <PopEffect key={current.key} fx={current} onDone={done} />;
    }
  }

  const overlay = (
    <View
      nativeID="giftEffect"
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        Platform.OS === 'web'
          ? ({ position: 'fixed', top: 0, right: 0, bottom: 0, left: 0, width: '100vw', height: '100dvh', zIndex: 2147483647, elevation: 2147483647, overflow: 'visible' } as any)
          : null,
      ]}
    >
      {effect}
      {banners.length ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: isMobileWeb ? 8 : 10, top: isMobileWeb ? Math.max(insets.top + 14, 72) : Math.round(winH * 0.4), gap: 8, width: isMobileWeb ? Math.max(0, winW - 20) : 340, maxWidth: '90%', zIndex: 10000, elevation: 10000 }}>
          {banners.map((b) => (
            <GiftBanner key={b.id} b={b} onGone={bannerGone} />
          ))}
        </View>
      ) : null}
    </View>
  );

  // Keep PWA gift effects outside Expo Router/Stack ancestors and their clipping.
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    return createPortal(overlay, document.body);
  }
  return overlay;
}

// ---------- Gift mewah: layar penuh, zoom, berputar, ledakan partikel ----------
const SPARKS = ['✨', '💖', '⭐', '💫', '💜', '🌟'];

function LuxuryGift({ fx, onDone }: { fx: GiftItem; onDone: (key: string) => void }) {
  const { width } = useWindowDimensions();
  const backdrop = useRef(new Animated.Value(0)).current;
  const zoom = useRef(new Animated.Value(0)).current;
  const spin = useRef(new Animated.Value(0)).current;
  const burst = useRef(new Animated.Value(0)).current;
  const ring = useRef(new Animated.Value(0)).current;
  const banner = useRef(new Animated.Value(0)).current;
  const out = useRef(new Animated.Value(0)).current;

  const particles = useMemo(
    () =>
      Array.from({ length: 20 }, (_, i) => {
        const angle = (i / 20) * Math.PI * 2 + Math.random() * 0.3;
        const dist = width * (0.32 + Math.random() * 0.22);
        return {
          x: Math.cos(angle) * dist,
          y: Math.sin(angle) * dist,
          char: i % 4 === 0 ? null : SPARKS[i % SPARKS.length],
          size: 18 + Math.random() * 16,
        };
      }),
    [width]
  );

  useEffect(() => {
    Animated.sequence([
      Animated.parallel([
        Animated.timing(backdrop, { toValue: 1, duration: 300, useNativeDriver: ND }),
        Animated.spring(zoom, { toValue: 1, friction: 5, tension: 60, useNativeDriver: ND }),
        Animated.timing(spin, { toValue: 1, duration: 900, easing: Easing.out(Easing.back(2)), useNativeDriver: ND }),
        Animated.sequence([
          Animated.delay(250),
          Animated.parallel([
            Animated.timing(burst, { toValue: 1, duration: 1300, easing: Easing.out(Easing.cubic), useNativeDriver: ND }),
            Animated.sequence([
              Animated.timing(ring, { toValue: 1, duration: 900, useNativeDriver: ND }),
              Animated.timing(ring, { toValue: 0, duration: 0, useNativeDriver: ND }),
              Animated.timing(ring, { toValue: 1, duration: 900, useNativeDriver: ND }),
            ]),
            Animated.spring(banner, { toValue: 1, friction: 6, useNativeDriver: ND }),
          ]),
        ]),
      ]),
      Animated.delay(1100),
      Animated.timing(out, { toValue: 1, duration: 450, useNativeDriver: ND }),
    ]).start(() => onDone(fx.key));
    const safety = setTimeout(() => onDone(fx.key), 7000);
    return () => clearTimeout(safety);
  }, [backdrop, zoom, spin, burst, ring, banner, out, onDone, fx.key]);

  const fade = out.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });
  const iconScale = Animated.multiply(
    zoom.interpolate({ inputRange: [0, 1], outputRange: [0.2, 1] }),
    out.interpolate({ inputRange: [0, 1], outputRange: [1, 1.4] })
  );
  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ['-200deg', '0deg'] });

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: Animated.multiply(backdrop, fade) }]}>
        <LinearGradient colors={['rgba(46,16,101,0.82)', 'rgba(131,24,67,0.72)', 'rgba(17,10,30,0.85)']} style={StyleSheet.absoluteFill} />
      </Animated.View>

      <Animated.View style={[StyleSheet.absoluteFill, s.center, { opacity: fade }]}>
        {/* Cincin cahaya */}
        <Animated.View
          style={[
            s.ring,
            {
              opacity: ring.interpolate({ inputRange: [0, 1], outputRange: [0.7, 0] }),
              transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [0.6, 2.6] }) }],
            },
          ]}
        />
        {/* Partikel */}
        {particles.map((p, i) => (
          <Animated.View
            key={i}
            style={{
              position: 'absolute',
              opacity: burst.interpolate({ inputRange: [0, 0.15, 0.8, 1], outputRange: [0, 1, 1, 0] }),
              transform: [
                { translateX: burst.interpolate({ inputRange: [0, 1], outputRange: [0, p.x] }) },
                { translateY: burst.interpolate({ inputRange: [0, 1], outputRange: [0, p.y] }) },
                { scale: burst.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0.2, 1.2, 0.7] }) },
              ],
            }}
          >
            {p.char ? (
              <Text style={{ fontSize: p.size }}>{p.char}</Text>
            ) : (
              <GiftIcon icon={fx.icon} imageUrl={fx.imageUrl} size={p.size + 6} />
            )}
          </Animated.View>
        ))}
        {/* Gift utama */}
        <Animated.View style={{ transform: [{ scale: iconScale }, { rotate }] }}>
          <GiftIcon icon={fx.icon} imageUrl={fx.imageUrl} size={170} />
        </Animated.View>
        {/* Spanduk */}
        <Animated.View
          style={{
            marginTop: 26,
            opacity: banner,
            transform: [{ translateY: banner.interpolate({ inputRange: [0, 1], outputRange: [40, 0] }) }],
          }}
        >
          <LinearGradient colors={['#FDE68A', '#F59E0B', '#EC4899']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.luxBanner}>
            <Text style={s.luxName}>
              {fx.name} x{fx.count}
            </Text>
            <Text style={s.luxSub}>
              {fx.from ? `dari ${fx.from} · ` : ''}
              {fx.hostIncome != null ? <>+{compact(fx.hostIncome)} <Diamond size={16} /></> : `${compact(fx.price * fx.count)} koin`}
            </Text>
          </LinearGradient>
        </Animated.View>
      </Animated.View>
    </View>
  );
}

// ---------- Perayaan WhatsApp terbuka ----------
const CONFETTI = ['🎉', '🎊', '💚', '✨', '💖', '🥳'];

function WaCelebration({ fx, onDone }: { fx: Extract<GiftFx, { kind: 'wa' }>; onDone: (key: string) => void }) {
  const { width, height } = useWindowDimensions();
  const show = useRef(new Animated.Value(0)).current;
  const fall = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(0)).current;

  const confetti = useMemo(
    () =>
      Array.from({ length: 24 }, (_, i) => ({
        x: Math.random() * width,
        drift: (Math.random() - 0.5) * 80,
        delay: Math.random() * 0.35,
        char: CONFETTI[i % CONFETTI.length],
        size: 18 + Math.random() * 14,
      })),
    [width]
  );

  useEffect(() => {
    Animated.parallel([
      Animated.spring(show, { toValue: 1, friction: 6, tension: 70, useNativeDriver: ND }),
      Animated.timing(fall, { toValue: 1, duration: 2600, easing: Easing.linear, useNativeDriver: ND }),
      Animated.loop(
        Animated.sequence([
          Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: ND }),
          Animated.timing(pulse, { toValue: 0, duration: 700, useNativeDriver: ND }),
        ])
      ),
    ]).start();
  }, [show, fall, pulse]);

  const close = () => {
    Animated.timing(show, { toValue: 0, duration: 200, useNativeDriver: ND }).start(() => onDone(fx.key));
  };

  const open = () => {
    if (fx.link) Linking.openURL(fx.link).catch(() => {});
    close();
  };

  return (
    <View style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay, opacity: show }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} />
      </Animated.View>

      {confetti.map((c, i) => (
        <Animated.Text
          key={i}
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: c.x,
            top: -40,
            fontSize: c.size,
            opacity: fall.interpolate({ inputRange: [0, c.delay, 0.85, 1], outputRange: [0, 1, 1, 0] }),
            transform: [
              { translateY: fall.interpolate({ inputRange: [0, 1], outputRange: [0, height * 0.9] }) },
              { translateX: fall.interpolate({ inputRange: [0, 1], outputRange: [0, c.drift] }) },
              { rotate: fall.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${i % 2 ? 360 : -360}deg`] }) },
            ],
          }}
        >
          {c.char}
        </Animated.Text>
      ))}

      <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, s.center]}>
        <Animated.View
          style={[
            s.waCard,
            { opacity: show, transform: [{ scale: show.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }] },
          ]}
        >
          <Animated.View
            style={[s.waIcon, { transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12] }) }] }]}
          >
            <Ionicons name="logo-whatsapp" size={46} color="#fff" />
          </Animated.View>
          <Text style={s.waTitle}>WhatsApp terbuka! 🎉</Text>
          <Text style={s.waSub}>
            {fx.hostName ? `Nomor WhatsApp ${fx.hostName}` : 'Nomor WhatsApp host'} sekarang bisa kamu lihat. Terima kasih atas
            hadiahmu!
          </Text>
          {fx.link ? (
            <Pressable onPress={open} style={s.waBtn}>
              <Ionicons name="logo-whatsapp" size={20} color="#fff" />
              <Text style={s.waBtnText}>Buka WhatsApp</Text>
            </Pressable>
          ) : null}
          <Pressable onPress={close} hitSlop={8} style={{ paddingVertical: 10 }}>
            <Text style={s.waLater}>Nanti saja</Text>
          </Pressable>
        </Animated.View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  normalGlow: {
    width: 150,
    height: 150,
    borderRadius: 75,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.65)',
    shadowColor: colors.pink,
    shadowOpacity: 0.5,
    shadowRadius: 30,
    elevation: 12,
  },
  pill: {
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(31,20,48,0.78)',
    maxWidth: 300,
  },
  pillText: { color: '#fff', fontWeight: '700', fontSize: 14, flexShrink: 1 },
  pillCount: { color: '#FDE68A', fontWeight: '900', fontSize: 22, fontStyle: 'italic' },
  ring: { position: 'absolute', width: 180, height: 180, borderRadius: 90, borderWidth: 6, borderColor: '#FDE68A' },
  luxBanner: { paddingHorizontal: 26, paddingVertical: 12, borderRadius: 999, alignItems: 'center' },
  luxName: { color: '#fff', fontWeight: '900', fontSize: 22, textShadowColor: 'rgba(0,0,0,0.25)', textShadowRadius: 4 },
  luxSub: { color: '#FFF7ED', fontWeight: '700', fontSize: 13, marginTop: 2 },
  waCard: {
    width: '84%',
    maxWidth: 360,
    backgroundColor: colors.surface,
    borderRadius: 28,
    paddingHorizontal: 22,
    paddingTop: 26,
    paddingBottom: 12,
    alignItems: 'center',
    gap: 8,
  },
  waIcon: { width: 84, height: 84, borderRadius: 42, backgroundColor: '#25D366', alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  waTitle: { fontSize: 22, fontWeight: '900', color: colors.text },
  waSub: { fontSize: 14, color: colors.textSub, textAlign: 'center', lineHeight: 20 },
  waBtn: {
    marginTop: 10,
    alignSelf: 'stretch',
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#25D366',
    paddingVertical: 14,
    borderRadius: 999,
  },
  waBtnText: { color: '#fff', fontWeight: '800', fontSize: 16 },
  waLater: { color: colors.textDim, fontWeight: '700' },
});
