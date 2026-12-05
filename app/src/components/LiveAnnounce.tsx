import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, ImageBackground, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from '@/components/I18nText';
import { GiftIcon } from '@/components/GiftIcon';
import { onRealtime } from '@/lib/realtime';

type Announce = {
  key: string;
  kind: 'gift' | 'lucky';
  liveId: number;
  from: { id: number; displayName: string };
  coins: number;
  gift: { name: string; icon: string | null; imageUrl: string | null };
};

const FRAMES = {
  gift: require('../../assets/announce-gift.png'),
  lucky: require('../../assets/announce-lucky.png'),
} as const;
const LUCKY_PLATE = require('../../assets/announce-lucky-plate.webp');
const LUCKY_SWEEP_SPEED = 85; // dp per detik: pelat meluncur dari kanan layar sampai keluar di kiri
const SPEED = 55; // dp per detik

/**
 * Pil pengumuman global di semua ruang live: gift besar (bingkai merah) dan kemenangan Lucky besar (bingkai ungu).
 * Teks berjalan di dalam pil; pengumuman diputar satu per satu. Dipasang di layar live (penonton dan host).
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
  if (cur.kind === 'lucky') {
    return (
      <View pointerEvents="none" style={[s.wrap, { top }]}>
        <LuckyPlate key={cur.key} a={cur} winW={winW} onDone={done} />
      </View>
    );
  }
  const w = Math.min(winW - 8, 372);
  const h = Math.round(w / 3.8);
  return (
    <View pointerEvents="none" style={[s.wrap, { top }]}>
      <Pill key={cur.key} a={cur} w={w} h={h} onDone={done} />
    </View>
  );
}

/** Kemenangan Lucky besar: pelat bergambar muncul dari kanan layar, meluncur ke kiri, lalu keluar (tidak berhenti di tengah). */
function LuckyPlate({ a, winW, onDone }: { a: Announce; winW: number; onDone: (key: string) => void }) {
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
      <ImageBackground source={LUCKY_PLATE} resizeMode="stretch" style={{ width: w, height: h }}>
        <View style={[s.plateBody, { paddingTop: h * 0.22, paddingBottom: h * 0.14, paddingHorizontal: w * 0.12 }]}>
          <Text style={s.plateName} numberOfLines={1}>
            {a.from.displayName}
          </Text>
          <View style={s.plateRow}>
            <Text style={s.plateText} numberOfLines={1}>
              get lucky {a.coins} coin
            </Text>
            <GiftIcon icon={a.gift.icon} imageUrl={a.gift.imageUrl} size={14} />
          </View>
        </View>
      </ImageBackground>
    </Animated.View>
  );
}

function Pill({ a, w, h, onDone }: { a: Announce; w: number; h: number; onDone: (key: string) => void }) {
  const fade = useRef(new Animated.Value(0)).current;
  const x = useRef(new Animated.Value(w)).current;
  const [contentW, setContentW] = useState(0);
  const boxW = Math.round(w * 0.72); // lebar area teks di dalam bingkai

  useEffect(() => {
    Animated.timing(fade, { toValue: 1, duration: 250, useNativeDriver: true }).start();
  }, [fade]);

  useEffect(() => {
    if (!contentW) return;
    x.setValue(boxW);
    const travel = boxW + contentW;
    const anim = Animated.timing(x, { toValue: -contentW, duration: Math.max(4000, (travel / SPEED) * 1000), easing: Easing.linear, useNativeDriver: true });
    anim.start(({ finished }) => {
      if (!finished) return;
      Animated.timing(fade, { toValue: 0, duration: 200, useNativeDriver: true }).start(() => onDone(a.key));
    });
    return () => anim.stop();
  }, [contentW, boxW, x, fade, a.key, onDone]);

  const text = a.kind === 'gift' ? `${a.from.displayName} send gift ${a.gift.name}` : `${a.from.displayName} get lucky ${a.coins} coin ${a.gift.name}`;
  return (
    <Animated.View style={{ opacity: fade }}>
      <ImageBackground source={FRAMES[a.kind]} resizeMode="stretch" style={{ width: w, height: h }}>
        <View style={[s.box, { left: Math.round((w - boxW) / 2), width: boxW, top: Math.round(h * 0.36), height: Math.round(h * 0.4) }]}>
          <Animated.View style={[s.row, { transform: [{ translateX: x }] }]} onLayout={(e) => setContentW(Math.ceil(e.nativeEvent.layout.width))}>
            <Text style={s.text} numberOfLines={1}>
              {text}
            </Text>
            <GiftIcon icon={a.gift.icon} imageUrl={a.gift.imageUrl} size={20} />
          </Animated.View>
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
  box: { position: 'absolute', overflow: 'hidden', justifyContent: 'center' },
  row: { position: 'absolute', left: 0, flexDirection: 'row', alignItems: 'center', gap: 6 },
  text: { color: '#fff', fontWeight: '700', fontSize: 13, textShadowColor: 'rgba(0,0,0,.55)', textShadowRadius: 3, textShadowOffset: { width: 0, height: 1 } },
});
