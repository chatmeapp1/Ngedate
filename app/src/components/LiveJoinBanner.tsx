import { Image } from 'expo-image';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { VideoEffect, type GiftItem } from '@/components/GiftEffects';

import { Animated, Easing, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from '@/components/I18nText';
import { Avatar } from '@/components/ui';
import type { LiveJoinEvent } from '@/lib/types';

// Papan nama per tingkat VIP: 1 hijau, 2 biru, 3 ungu, 4 emas, 5 merah
const PLAQUE = [
  null,
  require('../../assets/live/join-vip1.png'),
  require('../../assets/live/join-vip2.png'),
  require('../../assets/live/join-vip3.png'),
  require('../../assets/live/join-vip4.png'),
  require('../../assets/live/join-vip5.png'),
];
const SPARK = ['✨', '⭐', '💫', '✦'];
const ND = true;

/**
 * Efek masuk room untuk pengguna VIP (tingkat 1-5): papan nama bersinar meluncur dari kanan dengan pantulan,
 * kilau menyapu papan, percikan bintang, lalu meluncur keluar. Makin tinggi VIP makin ramai percikannya.
 * Diputar satu per satu; yang belum VIP tidak memicu efek.
 */
export function LiveJoinBanner({ events, onDone, bottom }: { events: LiveJoinEvent[]; onDone: (key: string) => void; bottom: number }) {
  const cur = events[0];
  if (!cur) return null;
  if (cur.user.fx?.url) return <FxVideo key={cur.key} ev={cur} onDone={onDone} bottom={bottom} />;
  return <Plaque key={cur.key} ev={cur} onDone={onDone} bottom={bottom} />;
}

/** Efek masuk berupa video MP4 (diatur admin per VIP). Bila gagal dimuat, kembali ke papan nama bawaan. */
function FxVideo({ ev, onDone, bottom }: { ev: LiveJoinEvent; onDone: (key: string) => void; bottom: number }) {
  const [failed, setFailed] = useState(false);
  const [pillDone, setPillDone] = useState(false);
  const fx = useMemo(
    () => ({ key: ev.key, videoUrl: ev.user.fx!.url, blend: ev.user.fx!.blend, soundUrl: null, dim: ev.user.fx!.blend, dimAlpha: 0.35 }) as unknown as GiftItem,
    [ev.key, ev.user.fx]
  );
  const done = useCallback(() => onDone(ev.key), [onDone, ev.key]);
  const fail = useCallback(() => setFailed(true), []);
  const pillEnd = useCallback(() => setPillDone(true), []);
  // Video gagal dimuat: giliran berikutnya setelah papan nama selesai
  useEffect(() => {
    if (failed && pillDone) onDone(ev.key);
  }, [failed, pillDone, onDone, ev.key]);
  return (
    <>
      {/* Pil "Nama bergabung" tetap tampil di samping video masuk; video menentukan kapan giliran berikutnya */}
      {!pillDone ? <Plaque ev={ev} onDone={pillEnd} bottom={bottom} /> : null}
      {!failed ? <VideoEffect fx={fx} onDone={done} onFail={fail} /> : null}
    </>
  );
}

function Plaque({ ev, onDone, bottom }: { ev: LiveJoinEvent; onDone: (key: string) => void; bottom: number }) {
  const { width } = useWindowDimensions();
  const vip = Math.max(1, Math.min(5, ev.user.vip));
  const w = Math.min(width - 24, 205 + vip * 5);
  const h = (w * 0.3) | 0;
  const slide = useRef(new Animated.Value(0)).current; // 0 di kanan luar layar -> 1 di tempat
  const out = useRef(new Animated.Value(0)).current; // 0 -> 1 keluar ke kiri
  const shine = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(0)).current;
  const burst = useRef(new Animated.Value(0)).current;

  const sparks = useMemo(
    () =>
      Array.from({ length: 4 + vip * 2 }, (_, i) => ({
        x: (i / (4 + vip * 2)) * w - w * 0.05 + Math.random() * 18,
        y: -h * 0.55 + Math.random() * h * 1.3,
        dx: (Math.random() - 0.5) * 36,
        dy: -18 - Math.random() * 30,
        size: 12 + Math.random() * 10,
        ch: SPARK[i % SPARK.length],
        delay: Math.random() * 500,
      })),
    [vip, w, h]
  );

  useEffect(() => {
    Animated.sequence([
      Animated.spring(slide, { toValue: 1, friction: 6, tension: 70, useNativeDriver: ND }),
      Animated.delay(vip >= 4 ? 2600 : 2000),
      Animated.timing(out, { toValue: 1, duration: 450, easing: Easing.in(Easing.cubic), useNativeDriver: ND }),
    ]).start(() => onDone(ev.key));
    Animated.sequence([Animated.delay(350), Animated.timing(shine, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: ND })]).start();
    Animated.timing(burst, { toValue: 1, duration: 1600, delay: 250, useNativeDriver: ND }).start();
    if (vip >= 3) Animated.loop(Animated.sequence([Animated.timing(pulse, { toValue: 1, duration: 600, useNativeDriver: ND }), Animated.timing(pulse, { toValue: 0, duration: 600, useNativeDriver: ND })])).start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tx = Animated.add(slide.interpolate({ inputRange: [0, 1], outputRange: [width, 0] }), out.interpolate({ inputRange: [0, 1], outputRange: [0, -width] }));
  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1 + vip * 0.006] });

  return (
    <View pointerEvents="none" style={[s.wrap, { bottom }]}>
      <Animated.View style={{ width: w, height: h, transform: [{ translateX: tx }, { scale }], opacity: out.interpolate({ inputRange: [0, 0.8, 1], outputRange: [1, 1, 0] }) }}>
        <Image source={PLAQUE[vip]} style={StyleSheet.absoluteFill} contentFit="fill" />
        {/* kilau yang menyapu papan */}
        <View style={[StyleSheet.absoluteFill, { overflow: 'hidden', borderRadius: h / 2 }]}>
          <Animated.View style={[s.shine, { height: h * 1.6, transform: [{ translateX: shine.interpolate({ inputRange: [0, 1], outputRange: [-60, w + 20] }) }, { rotate: '18deg' }] }]} />
        </View>
        <View style={s.content}>
          <Avatar uri={ev.user.avatarUrl} name={ev.user.displayName} size={h * 0.46} />
          <Text style={[s.text, { fontSize: h * 0.2 }]} numberOfLines={1}>
            {ev.user.displayName} bergabung
          </Text>
        </View>
        {sparks.map((p, i) => (
          <Animated.Text
            key={i}
            style={{
              position: 'absolute',
              left: p.x,
              top: h / 2 + p.y,
              fontSize: p.size,
              opacity: burst.interpolate({ inputRange: [0, 0.15 + p.delay / 2000, 0.5, 1], outputRange: [0, 0, 1, 0] }),
              transform: [
                { translateX: burst.interpolate({ inputRange: [0, 1], outputRange: [0, p.dx] }) },
                { translateY: burst.interpolate({ inputRange: [0, 1], outputRange: [0, p.dy] }) },
                { scale: burst.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.3, 1.2, 0.6] }) },
              ],
            }}
          >
            {p.ch}
          </Animated.Text>
        ))}
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'flex-start', paddingLeft: 12, overflow: 'visible', zIndex: 30, elevation: 30 },
  shine: { position: 'absolute', top: -10, width: 28, backgroundColor: 'rgba(255,255,255,0.45)' },
  content: { ...StyleSheet.absoluteFillObject, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: '9%' },
  text: { color: '#fff', fontWeight: '600', textShadowColor: 'rgba(0,0,0,0.55)', textShadowRadius: 4, textShadowOffset: { width: 0, height: 1 }, flexShrink: 1 },
});
