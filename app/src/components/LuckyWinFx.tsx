import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from '@/components/I18nText';
import { playCring } from '@/lib/giftSound';
import { onLuckyResult } from '@/lib/luckyFx';

const BIG_MULT = 50; // lencana "N Kali" hanya untuk pengali sebesar ini ke atas
const ND = true;
const COIN = require('../../assets/coin-gold.png');

type Coin = { id: number; x: number; size: number; delay: number; dur: number; spin: number };
let seq = 0;

/** Efek di layar pengirim saat Lucky Gift menang: suara cring, hujan koin, dan lencana "N Kali" untuk pengali besar. */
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

function WinBadge({ mult }: { mult: number }) {
  const pop = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.sequence([
      Animated.spring(pop, { toValue: 1, friction: 5, tension: 120, useNativeDriver: ND }),
      Animated.delay(1700),
      Animated.timing(pop, { toValue: 0, duration: 350, useNativeDriver: ND }),
    ]).start();
  }, [pop]);
  return (
    <View style={s.badgeWrap}>
      <Animated.View style={{ opacity: pop, transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) }] }}>
        <LinearGradient colors={['#FDE68A', '#F59E0B', '#B45309']} start={{ x: 0.2, y: 0 }} end={{ x: 0.8, y: 1 }} style={s.badgeOuter}>
          <LinearGradient colors={['#7C1D1D', '#3B0A0A']} style={s.badgeInner}>
            <Text style={s.mult}>{mult}</Text>
            <Text style={s.kali}>Kali</Text>
          </LinearGradient>
        </LinearGradient>
        <Text style={s.crown}>👑</Text>
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  badgeWrap: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  badgeOuter: { padding: 4, borderRadius: 28, minWidth: 170 },
  badgeInner: { borderRadius: 24, paddingHorizontal: 26, paddingVertical: 10, alignItems: 'center' },
  mult: { color: '#FCD34D', fontSize: 52, fontWeight: '900', lineHeight: 58, textShadowColor: '#000', textShadowRadius: 6 },
  kali: { color: '#FDE68A', fontSize: 22, fontWeight: '800', marginTop: -4 },
  crown: { position: 'absolute', top: -26, alignSelf: 'center', fontSize: 34 },
});
