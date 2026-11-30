import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';

const GOLD = '#FFD54A';
const PINK = '#FF6BC1';
const CYAN = '#5EE7FF';
const SPARKS: { x: string; y: string; size: number; delay: number }[] = [
  { x: '8%', y: '6%', size: 13, delay: 0 },
  { x: '86%', y: '12%', size: 11, delay: 500 },
  { x: '90%', y: '48%', size: 9, delay: 1100 },
  { x: '5%', y: '58%', size: 10, delay: 800 },
  { x: '78%', y: '90%', size: 12, delay: 300 },
  { x: '18%', y: '92%', size: 9, delay: 1400 },
];

/**
 * Efek berkilau untuk kartu host teratas (penghasilan terbesar): bingkai yang warnanya bergulir emas-pink-biru,
 * kilau putih yang menyapu kartu, dan bintang kecil yang berkedip. Dipasang di atas kartu (tidak menerima sentuhan).
 */
export function TopGlow({ radius }: { radius: number }) {
  const color = useRef(new Animated.Value(0)).current; // 0..1 siklus warna (JS driver)
  const sweep = useRef(new Animated.Value(0)).current;
  const twinkle = useRef(SPARKS.map(() => new Animated.Value(0))).current;

  useEffect(() => {
    const c = Animated.loop(Animated.timing(color, { toValue: 1, duration: 3600, easing: Easing.linear, useNativeDriver: false }));
    const sw = Animated.loop(
      Animated.sequence([Animated.timing(sweep, { toValue: 1, duration: 1500, easing: Easing.inOut(Easing.quad), useNativeDriver: true }), Animated.delay(1400), Animated.timing(sweep, { toValue: 0, duration: 0, useNativeDriver: true })])
    );
    const tw = twinkle.map((v, i) =>
      Animated.loop(Animated.sequence([Animated.delay(SPARKS[i].delay), Animated.timing(v, { toValue: 1, duration: 450, useNativeDriver: true }), Animated.timing(v, { toValue: 0, duration: 650, useNativeDriver: true }), Animated.delay(900)]))
    );
    c.start();
    sw.start();
    tw.forEach((t) => t.start());
    return () => {
      c.stop();
      sw.stop();
      tw.forEach((t) => t.stop());
    };
  }, [color, sweep, twinkle]);

  const borderColor = color.interpolate({ inputRange: [0, 0.33, 0.66, 1], outputRange: [GOLD, PINK, CYAN, GOLD] });
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden' }]}>
      <Animated.View style={[StyleSheet.absoluteFill, { borderRadius: radius, borderWidth: 3, borderColor }]} />
      <Animated.View style={[s.shine, { transform: [{ translateX: sweep.interpolate({ inputRange: [0, 1], outputRange: [-120, 320] }) }, { rotate: '20deg' }] }]} />
      {SPARKS.map((p, i) => (
        <Animated.Text key={i} style={{ position: 'absolute', left: p.x as never, top: p.y as never, fontSize: p.size, opacity: twinkle[i], transform: [{ scale: twinkle[i].interpolate({ inputRange: [0, 1], outputRange: [0.4, 1.15] }) }] }}>
          ✨
        </Animated.Text>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  shine: { position: 'absolute', top: -40, bottom: -40, width: 38, backgroundColor: 'rgba(255,255,255,0.32)' },
});
