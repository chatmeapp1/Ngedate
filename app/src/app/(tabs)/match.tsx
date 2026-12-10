import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Modal, PanResponder, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from '@/components/I18nText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HostLevelBadge } from '@/components/Badges';
import { Coin, Empty, Loading } from '@/components/ui';
import { Verified } from '@/components/Verified';
import { api } from '@/lib/api';
import { countryName, flag } from '@/lib/countries';
import { openChat } from '@/lib/openChat';
import { DarkStatus } from '@/components/DarkStatus';
import { usePalette, type Palette } from '@/lib/palette';
import { gradients } from '@/lib/theme';
import type { Host } from '@/lib/types';

type Card = Host & { photos?: string[]; liveTitle?: string | null };

const SWIPE = 110;

/** Match: geser kartu host ke kanan = suka, ke kiri = lewati. */
export default function Match() {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [deck, setDeck] = useState<Card[] | null>(null);
  const [liked, setLiked] = useState<number | null>(null);
  const [matched, setMatched] = useState<Card | null>(null);
  const fetching = useRef(false);
  const seen = useRef(new Set<number>());
  const pos = useRef(new Animated.ValueXY()).current;
  const dragged = useRef(false); // geseran tidak dihitung sebagai ketukan
  const deckRef = useRef<Card[]>([]);
  deckRef.current = deck ?? [];

  const load = useCallback(async () => {
    if (fetching.current) return;
    fetching.current = true;
    try {
      const more = await api.get<Card[]>('/api/match/deck?limit=10');
      const fresh = more.filter((h) => !seen.current.has(h.id));
      fresh.forEach((h) => seen.current.add(h.id));
      setDeck((d) => [...(d ?? []), ...fresh]);
    } catch {
      setDeck((d) => d ?? []);
    } finally {
      fetching.current = false;
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (deck === null) load();
    }, [deck, load])
  );

  const decide = useCallback(
    (dir: 1 | -1) => {
      const top = deckRef.current[0];
      if (!top) return;
      Animated.timing(pos, { toValue: { x: dir * width * 1.3, y: 0 }, duration: 200, useNativeDriver: false }).start(() => {
        pos.setValue({ x: 0, y: 0 });
        setDeck((d) => (d ? d.slice(1) : d));
        if (deckRef.current.length <= 4) load();
      });
      if (dir === 1) {
        api
          .post<{ matched?: boolean }>(`/api/users/${top.id}/like`)
          .then((r) => {
            if (r?.matched) setMatched(top);
          })
          .catch(() => {});
        setLiked(top.id);
      } else {
        api.post(`/api/match/${top.id}/skip`).catch(() => {});
      }
    },
    [pos, width, load]
  );
  const decideRef = useRef(decide);
  decideRef.current = decide;

  useEffect(() => {
    if (liked === null) return;
    const t = setTimeout(() => setLiked(null), 900);
    return () => clearTimeout(t);
  }, [liked]);

  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy),
      onPanResponderGrant: () => {
        dragged.current = false;
      },
      onPanResponderMove: (e, g) => {
        if (Math.abs(g.dx) > 6) dragged.current = true;
        pos.setValue({ x: g.dx, y: g.dy });
      },
      onPanResponderRelease: (_, g) => {
        setTimeout(() => {
          dragged.current = false;
        }, 150);
        if (g.dx > SWIPE) decideRef.current(1);
        else if (g.dx < -SWIPE) decideRef.current(-1);
        else Animated.spring(pos, { toValue: { x: 0, y: 0 }, useNativeDriver: false, friction: 6 }).start();
      },
    })
  ).current;

  const cardW = width - 32;
  const cardH = Math.min(height - insets.top - insets.bottom - 230, cardW * 1.55);
  const rotate = pos.x.interpolate({ inputRange: [-width, 0, width], outputRange: ['-14deg', '0deg', '14deg'] });
  const likeOp = pos.x.interpolate({ inputRange: [0, SWIPE], outputRange: [0, 1], extrapolate: 'clamp' });
  const skipOp = pos.x.interpolate({ inputRange: [-SWIPE, 0], outputRange: [1, 0], extrapolate: 'clamp' });

  const top = deck?.[0];
  const next = deck?.[1];
  const photoOf = (h: Card) => h.avatarUrl ?? h.photos?.[0] ?? null;

  const body = (h: Card) => (
    <>
      {/* Bingkai tipis ungu-emas */}
      <LinearGradient colors={['#F5C453', '#A855F7', '#F5C453']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[StyleSheet.absoluteFill, { borderRadius: 26 }]} />
      <View style={s.photo}>
        {photoOf(h) ? <Image source={{ uri: photoOf(h)! }} style={StyleSheet.absoluteFill} contentFit="cover" transition={120} /> : <LinearGradient colors={gradients.brand} style={StyleSheet.absoluteFill} />}
        {/* Gradasi bawah supaya nama menonjol */}
        <LinearGradient colors={['rgba(20,6,50,0)', 'rgba(20,6,50,0.55)', 'rgba(20,6,50,0.92)']} locations={[0, 0.55, 1]} style={s.fade} />
      </View>
      <View style={s.info}>
        <View style={s.row}>
          <Text style={s.name} numberOfLines={1}>
            {h.displayName}
          </Text>
          {h.verified ? <Verified size={18} /> : null}
        </View>
        <View style={s.row}>
          {h.age ? <Text style={s.sub}>{h.age}</Text> : null}
          {h.countryCode ? <Text style={s.sub}>{`${flag(h.countryCode)} ${countryName(h.countryCode)}`}</Text> : null}
          {h.level != null ? <HostLevelBadge level={h.level} size={17} /> : null}
        </View>
        <View style={s.row}>
          <View style={[s.dot, { backgroundColor: h.online ? colors.online : '#9CA3AF' }]} />
          <Text style={s.sub}>{h.online ? 'Online' : 'Offline'}</Text>
          <View style={{ flex: 1 }} />
          <Coin size={13} />
          <Text style={s.sub}>{h.chatPrice}/pesan</Text>
        </View>
      </View>
    </>
  );

  return (
    <View style={{ flex: 1, paddingTop: insets.top + 14, backgroundColor: '#140B2A' }}>
      <Image source={require('../../../assets/home/bg.webp')} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="top" pointerEvents="none" />
      <DarkStatus />
      <Text style={s.title}>Match</Text>

      {deck === null ? (
        <Loading />
      ) : !top ? (
        <View style={{ flex: 1, justifyContent: 'center' }}>
          <Empty dark={colors.dark} icon="heart-circle-outline" title="Kartu habis" subtitle="Kamu sudah melihat semua host untuk saat ini. Coba lagi nanti." />
          <Pressable
            onPress={() => {
              seen.current.clear();
              setDeck(null);
              load();
            }}
            style={s.reload}
          >
            <Text style={s.reloadText}>Muat ulang</Text>
          </Pressable>
        </View>
      ) : (
        <View style={{ alignItems: 'center', marginTop: 14 }}>
          <View style={{ width: cardW, height: cardH }}>
            {next ? (
              <View style={[s.card, { width: cardW, height: cardH, transform: [{ scale: 0.95 }], top: 10 }]}>{body(next)}</View>
            ) : null}
            <Animated.View
              {...pan.panHandlers}
              style={[s.card, { width: cardW, height: cardH, transform: [{ translateX: pos.x }, { translateY: pos.y }, { rotate }] }]}
            >
              <Pressable style={StyleSheet.absoluteFill} onPress={() => !dragged.current && router.push({ pathname: '/host/[id]', params: { id: String(top.id) } })} />
              <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                {body(top)}
              </View>
              <Animated.View pointerEvents="none" style={[s.stamp, s.stampLike, { opacity: likeOp }]}>
                <Text style={[s.stampText, { color: colors.online }]}>SUKA</Text>
              </Animated.View>
              <Animated.View pointerEvents="none" style={[s.stamp, s.stampSkip, { opacity: skipOp }]}>
                <Text style={[s.stampText, { color: colors.danger }]}>LEWATI</Text>
              </Animated.View>
              {top.liveId ? (
                <Pressable onPress={() => router.push({ pathname: '/live/[id]', params: { id: String(top.liveId) } })} style={s.liveBadge}>
                  <View style={s.liveDot} />
                  <Text style={s.liveText}>LIVE · Tonton</Text>
                </Pressable>
              ) : null}
            </Animated.View>
          </View>

          <View style={[s.actions, { width: cardW }]}>
            <Pressable onPress={() => decide(-1)} style={s.pill}>
              <Ionicons name="close" size={34} color="#fff" />
            </Pressable>
            <Pressable onPress={() => openChat(top.id)} style={s.pill}>
              <Ionicons name="chatbubble-ellipses" size={28} color="#F5C453" />
            </Pressable>
            <Pressable onPress={() => decide(1)} style={s.pill}>
              <Ionicons name="heart" size={32} color="#FF3B5C" />
            </Pressable>
          </View>
        </View>
      )}

      <Modal visible={!!matched} transparent animationType="fade" onRequestClose={() => setMatched(null)}>
        <View style={s.modalBg}>
          <View style={s.modalCard}>
            <Text style={s.matchTitle}>Cocok! 🎉</Text>
            <View style={s.matchAvatar}>
              {matched && photoOf(matched) ? <Image source={{ uri: photoOf(matched)! }} style={StyleSheet.absoluteFill} contentFit="cover" /> : <LinearGradient colors={gradients.brand} style={StyleSheet.absoluteFill} />}
            </View>
            <Text style={s.matchSub}>{matched ? `${matched.displayName} juga menyukaimu` : ''}</Text>
            <Pressable
              onPress={() => {
                const id = matched?.id;
                setMatched(null);
                if (id) openChat(id);
              }}
              style={s.matchBtn}
            >
              <Text style={s.reloadText}>Kirim pesan</Text>
            </Pressable>
            <Pressable onPress={() => setMatched(null)} hitSlop={8}>
              <Text style={s.matchLater}>Lanjut geser</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {liked !== null ? (
        <View pointerEvents="none" style={s.toast}>
          <Ionicons name="heart" size={16} color="#fff" />
          <Text style={s.toastText}>Disukai</Text>
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  title: { fontSize: 20, fontWeight: '800', color: '#fff', textAlign: 'center' },
  card: { position: 'absolute', left: 0, top: 0, borderRadius: 26, backgroundColor: '#2A0F57', shadowColor: '#A855F7', shadowOpacity: 0.7, shadowRadius: 18, shadowOffset: { width: 0, height: 0 }, elevation: 12 },
  photo: { position: 'absolute', left: 2.5, right: 2.5, top: 2.5, bottom: 2.5, borderRadius: 24, overflow: 'hidden', backgroundColor: colors.surfaceAlt },
  fade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 260 },
  info: { position: 'absolute', left: 20, right: 20, bottom: 20, gap: 5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { flexShrink: 1, color: '#fff', fontSize: 28, fontWeight: '800', textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 6, textShadowOffset: { width: 0, height: 1 } },
  sub: { color: 'rgba(255,255,255,0.92)', fontSize: 14, fontWeight: '500' },
  dot: { width: 9, height: 9, borderRadius: 5 },
  stamp: { position: 'absolute', top: 28, borderWidth: 3, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 3 },
  stampLike: { left: 22, borderColor: colors.online, transform: [{ rotate: '-12deg' }] },
  stampSkip: { right: 22, borderColor: colors.danger, transform: [{ rotate: '12deg' }] },
  stampText: { fontSize: 26, fontWeight: '800' },
  actions: { flexDirection: 'row', gap: 14, marginTop: 16 },
  pill: { flex: 1, height: 58, borderRadius: 29, backgroundColor: 'rgba(40,12,80,0.75)', borderWidth: 1.5, borderColor: 'rgba(245,196,83,0.8)', alignItems: 'center', justifyContent: 'center' },
  toast: { position: 'absolute', alignSelf: 'center', top: 110, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(17,10,30,0.75)', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18 },
  toastText: { color: '#fff', fontWeight: '600' },
  liveBadge: { position: 'absolute', top: 16, left: 16, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#EF2D6B', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16 },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#fff' },
  liveText: { color: '#fff', fontSize: 12, fontWeight: '800' },
  modalBg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  modalCard: { width: '100%', maxWidth: 340, backgroundColor: colors.surface, borderRadius: 24, padding: 24, alignItems: 'center', gap: 12 },
  matchTitle: { color: colors.text, fontSize: 26, fontWeight: '800' },
  matchAvatar: { width: 120, height: 120, borderRadius: 60, overflow: 'hidden', backgroundColor: colors.surfaceAlt },
  matchSub: { color: colors.textSub, fontSize: 14, textAlign: 'center' },
  matchBtn: { alignSelf: 'stretch', height: 46, borderRadius: 23, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  matchLater: { color: colors.textDim, fontSize: 13, marginTop: 2 },
  reload: { alignSelf: 'center', marginTop: 8, paddingHorizontal: 22, height: 40, borderRadius: 20, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  reloadText: { color: '#fff', fontWeight: '600' },
});
