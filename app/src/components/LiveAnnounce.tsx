import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, ImageBackground, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from '@/components/I18nText';
import { GiftIcon } from '@/components/GiftIcon';
import { useSegments } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { emitRealtime, onRealtime } from '@/lib/realtime';

type Announce = {
  key: string;
  kind: 'gift' | 'lucky';
  liveId: number;
  from: { id: number; displayName: string };
  coins: number;
  gift: { name: string; icon: string | null; imageUrl: string | null };
};

const PLATES = {
  lucky: require('../../assets/announce-lucky-plate.webp'),
  gift: require('../../assets/announce-gift-plate.webp'),
} as const;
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
        if (a) emitRealtime('announce:seen', { key: a.key, kind: a.kind });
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

/** Pengumuman besar (gift besar / kemenangan Lucky besar): pelat bergambar meluncur dari kanan layar ke kiri, lalu keluar. */
function Plate({ a, winW, onDone }: { a: Announce; winW: number; onDone: (key: string) => void }) {
  const h = 56; // setinggi pil Lucky di bawah, dibuat agak memanjang
  const w = Math.min(winW - 40, 290);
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
        <View style={[s.plateBody, { paddingTop: h * 0.22, paddingBottom: h * 0.14, paddingHorizontal: w * 0.12 }]}>
          <Text style={s.plateName} numberOfLines={1}>
            {a.from.displayName}
          </Text>
          <View style={s.plateRow}>
            <Text style={s.plateText} numberOfLines={1}>
              {a.kind === 'gift' ? `send gift ${a.gift.name}` : `get lucky ${a.coins} coin`}
            </Text>
            <GiftIcon icon={a.gift.icon} imageUrl={a.gift.imageUrl} size={14} />
          </View>
        </View>
      </ImageBackground>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  plateBody: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  plateName: { color: '#fff', fontSize: 11, fontWeight: '600', textShadowColor: 'rgba(60,0,90,.85)', textShadowRadius: 3 },
  plateRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 0 },
  plateText: { color: '#FDE047', fontSize: 12, fontWeight: '700', textShadowColor: 'rgba(60,0,90,.85)', textShadowRadius: 3 },
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 50 },
});
