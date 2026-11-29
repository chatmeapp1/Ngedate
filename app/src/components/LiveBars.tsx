import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';

/** Ikon sinyal hijau yang bergerak (tiga batang naik turun), tanda host sedang live. */
export function LiveBars({ size = 14, color = '#22E55E' }: { size?: number; color?: string }) {
  const vals = useRef([new Animated.Value(0.35), new Animated.Value(0.8), new Animated.Value(0.5)]).current;

  useEffect(() => {
    const loops = vals.map((v, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.timing(v, { toValue: 1, duration: 380 + i * 90, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
          Animated.timing(v, { toValue: 0.3, duration: 380 + i * 90, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        ])
      )
    );
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [vals]);

  const barW = Math.max(2, Math.round(size / 4.5));
  return (
    <View style={[s.row, { height: size, gap: Math.max(1, barW - 1) }]}>
      {vals.map((v, i) => (
        <Animated.View key={i} style={{ width: barW, height: size, borderRadius: barW, backgroundColor: color, transform: [{ scaleY: v }] }} />
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-end' },
});
