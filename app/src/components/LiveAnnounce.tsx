import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, ImageBackground, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from '@/components/I18nText';
import { GiftIcon } from '@/components/GiftIcon';
import { useSegments } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { onRealtime } from '@/lib/realtime';

type Announce = {
  key: string;
  kind: 'gift' | 'lucky';
  liveId: number;
  from: { id: number; displayName: string };
  coins: number;
  gift: { name: string; icon: string | null; imageUrl: string | null };
};

const PLATES = {
  lucky: require('../../assets/announce-gold-bar.webp'),
  gift: require('../../assets/announce-pink-bar.webp'),
} as const;
const PLATE_W = 420; // lebar tetap; tinggi mengikuti rasio gambar asli (1000 x tinggi)
// tinggi gambar (dari 1000 lebar) dan sisi kiri/kanan area teks (porsi lebar) yang bebas dari sayap hiasan
const PLATE_DIM = { gold: { aspect: 67, l: 0.17, r: 0.19 }, pink: { aspect: 83, l: 0.2, r: 0.09 } } as const;
const MARQUEE_SPEED = 55; // dp per detik
const LUCKY_SWEEP_SPEED = 85; // dp per detik: pelat meluncur dari kanan layar sampai keluar di kiri

/**
 * Dipasang sekali di layout utama (di atas efek gift layar penuh supaya pelat tidak tertutup) dan hanya aktif di layar live.
 */
export function LiveAnnounceRoot() {
  const insets = useSafeAreaInsets();
  const segments = useSegments() as string[];
  if (!segments.includes('live')) return null;
  return <LiveAnnounce top={insets.top + 88} />;
}

/**
 * Pengumuman global di semua ruang live: gift besar (pelat biru) dan kemenangan Lucky besar (pelat ungu).
 * Pelat meluncur dari kanan ke kiri; pengumuman diputar satu per satu. Dipasang di layar live (penonton dan host).
 */
export function LiveAnnounce({ top }: { top: number }) {
  const { width: winW } = useWindowDimensions();
  const [queue, setQueue] = useState<Announce[]>([]);
  const seen = useRef(new Set<string>());

  useEffect(
    () =>
      onRealtime<Announce>('live:announce', (a) => {
        if (!a || seen.current.has(a.key)) return;
        seen.current.add(a.key);
        if (seen.current.size > 100) seen.current.delete(seen.current.values().next().value as string);
        setQueue((q) => (q.length >= 6 ? q : [...q, a]));
      }),
    []
  );
  const done = useCallback((key: string) => setQueue((q) => (q[0]?.key === key ? q.slice(1) : q)), []);

  const cur = queue[0];
  if (!cur) return null;
  return (
    <View pointerEvents="none" style={[s.wrap, { top }]}>
      <Plate key={cur.key} a={cur} winW={winW} onDone={done} />
    </View>
  );
}

/** Pengumuman besar (gift besar / kemenangan Lucky besar): pelat meluncur dari kanan layar ke kiri; teks di dalamnya berjalan (marquee) satu baris. */
function Plate({ a, winW, onDone }: { a: Announce; winW: number; onDone: (key: string) => void }) {
  const w = PLATE_W;
  const dim = PLATE_DIM[a.kind === 'gift' ? 'pink' : 'gold'];
  const h = Math.round((w * dim.aspect) / 1000);
  const x = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const travel = winW + w;
    const anim = Animated.timing(x, { toValue: 1, duration: Math.max(4500, (travel / LUCKY_SWEEP_SPEED) * 1000), easing: Easing.linear, useNativeDriver: true });
    anim.start(({ finished }) => {
      if (finished) onDone(a.key);
    });
    return () => anim.stop();
  }, [x, winW, w, a.key, onDone]);
  const translateX = x.interpolate({ inputRange: [0, 1], outputRange: [(winW + w) / 2, -(winW + w) / 2] });
  return (
    <Animated.View style={{ width: w, height: h, transform: [{ translateX }] }}>
      <ImageBackground source={PLATES[a.kind]} resizeMode="stretch" style={{ width: w, height: h }}>
        <View style={[s.plateBody, { paddingTop: h * 0.1, paddingBottom: h * 0.1, paddingLeft: w * dim.l, paddingRight: w * dim.r }]}>
          <Marquee a={a} />
        </View>
      </ImageBackground>
    </Animated.View>
  );
}

/** Teks satu baris yang berjalan dari kanan ke kiri di dalam pelat (diulang). */
function Marquee({ a }: { a: Announce }) {
  const [boxW, setBoxW] = useState(0);
  const [textW, setTextW] = useState(0);
  const x = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!boxW || !textW) return;
    x.setValue(boxW);
    const anim = Animated.loop(Animated.timing(x, { toValue: -textW, duration: ((boxW + textW) / MARQUEE_SPEED) * 1000, easing: Easing.linear, useNativeDriver: true }));
    anim.start();
    return () => anim.stop();
  }, [boxW, textW, x]);
  return (
    <View style={s.marqueeBox} onLayout={(e) => setBoxW(e.nativeEvent.layout.width)}>
      <Animated.View style={[s.marqueeRow, { transform: [{ translateX: x }], opacity: boxW && textW ? 1 : 0 }]} onLayout={(e) => setTextW(e.nativeEvent.layout.width)}>
        <Text style={s.plateName} numberOfLines={1}>
          {a.from.displayName}
        </Text>
        <Text style={s.plateText} numberOfLines={1}>
          {a.kind === 'gift' ? ` send gift ${a.gift.name}` : ` get lucky ${a.coins} coin`}
        </Text>
        <GiftIcon icon={a.gift.icon} imageUrl={a.gift.imageUrl} size={15} />
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  plateBody: { ...StyleSheet.absoluteFillObject, justifyContent: 'center' },
  marqueeBox: { overflow: 'hidden', justifyContent: 'center', height: '100%' },
  marqueeRow: { position: 'absolute', left: 0, flexDirection: 'row', alignItems: 'center', gap: 3 },
  plateName: { color: '#fff', fontSize: 11, fontWeight: '700', textShadowColor: 'rgba(0,0,0,.7)', textShadowRadius: 3 },
  plateText: { color: '#FFF3B0', fontSize: 11, fontWeight: '700', textShadowColor: 'rgba(0,0,0,.7)', textShadowRadius: 3 },
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 50 },
});
