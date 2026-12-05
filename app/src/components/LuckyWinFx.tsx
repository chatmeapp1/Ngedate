import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, StyleSheet, View, useWindowDimensions } from 'react-native';
import { playCring } from '@/lib/giftSound';
import { onLuckyResult } from '@/lib/luckyFx';

const BIG_MULT = 50; // pengali "xN" hanya untuk pengali sebesar ini ke atas
const ND = true;
const COIN = require('../../assets/coin-gold.png');

type Coin = { id: number; x: number; size: number; delay: number; dur: number; spin: number };
let seq = 0;

/** Efek di layar pengirim saat Lucky Gift menang: suara cring, hujan koin, dan pengali "xN" untuk pengali besar. */
export function LuckyWinFx() {
  const { width, height } = useWindowDimensions();
  const [coins, setCoins] = useState<Coin[]>([]);
  const [badge, setBadge] = useState<{ id: number; mult: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () =>
      onLuckyResult((r) => {
        if (r.win <= 0) return;
        playCring();
        const n = Math.min(60, 14 + Math.round(Math.sqrt(r.best) * 4) + Math.min(10, r.hits));
        const batch = Array.from({ length: n }, (_, i): Coin => ({
          id: ++seq,
          x: Math.random() * (width - 30),
          size: 14 + Math.random() * 8,
          delay: Math.random() * 700 + (i % 5) * 20,
          dur: 1300 + Math.random() * 900,
          spin: (Math.random() - 0.5) * 6,
        }));
        setCoins(batch);
        if (r.best >= BIG_MULT) setBadge({ id: ++seq, mult: r.best });
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          setCoins([]);
          setBadge(null);
        }, 3200);
      }),
    [width]
  );
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  if (!coins.length && !badge) return null;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {coins.map((c) => (
        <FallingCoin key={c.id} c={c} h={height} />
      ))}
      {badge ? <WinBadge key={badge.id} mult={badge.mult} /> : null}
    </View>
  );
}

function FallingCoin({ c, h }: { c: Coin; h: number }) {
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(t, { toValue: 1, duration: c.dur, delay: c.delay, easing: Easing.in(Easing.quad), useNativeDriver: ND }).start();
  }, [t, c.dur, c.delay]);
  return (
    <Animated.Image
      source={COIN}
      style={{
        position: 'absolute',
        left: c.x,
        top: -50,
        width: c.size,
        height: c.size,
        opacity: t.interpolate({ inputRange: [0, 0.05, 0.85, 1], outputRange: [0, 1, 1, 0] }),
        transform: [
          { translateY: t.interpolate({ inputRange: [0, 1], outputRange: [0, h + 80] }) },
          { rotate: t.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${c.spin * 180}deg`] }) },
        ],
      }}
    />
  );
}

const DIGITS: Record<string, number> = {
  '0': require('../../assets/count/0.webp'),
  '1': require('../../assets/count/1.webp'),
  '2': require('../../assets/count/2.webp'),
  '3': require('../../assets/count/3.webp'),
  '4': require('../../assets/count/4.webp'),
  '5': require('../../assets/count/5.webp'),
  '6': require('../../assets/count/6.webp'),
  '7': require('../../assets/count/7.webp'),
  '8': require('../../assets/count/8.webp'),
  '9': require('../../assets/count/9.webp'),
  x: require('../../assets/count/x.webp'),
};
const GLYPH_H = 24; // tinggi angka (dp); lebar mengikuti rasio gambar
const GLYPH_W: Record<string, number> = { x: (GLYPH_H * 90) / 108 };

/** Pengali kemenangan Lucky ("x50") dari gambar angka, kecil, di samping kanan pil gift (di luar pil). */
function WinBadge({ mult }: { mult: number }) {
  const { width, height } = useWindowDimensions();
  const pop = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.sequence([
      Animated.spring(pop, { toValue: 1, friction: 5, tension: 120, useNativeDriver: ND }),
      Animated.delay(1700),
      Animated.timing(pop, { toValue: 0, duration: 350, useNativeDriver: ND }),
    ]).start();
  }, [pop]);
  const chars = `x${mult}`.split('');
  const totalW = chars.reduce((n, c) => n + (GLYPH_W[c] ?? (GLYPH_H * 78) / 108), 0);
  // pil gift berada di kiri (lebar sampai sekitar 265 dp) pada tinggi 40% layar; pengali diletakkan tepat di kanannya
  const left = Math.max(8, Math.min(272, width - totalW - 6));
  const top = Math.round(height * 0.4) + 12;
  return (
    <Animated.View style={{ position: 'absolute', left, top, flexDirection: 'row', opacity: pop, transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) }] }}>
      {chars.map((c, i) => (
        <Image key={i} source={DIGITS[c]} resizeMode="contain" style={{ height: GLYPH_H, width: GLYPH_W[c] ?? (GLYPH_H * 78) / 108 }} />
      ))}
    </Animated.View>
  );
}
