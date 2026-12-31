import { Text } from '@/components/I18nText';
import { Image } from 'expo-image';
import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';

/** Layar tunggu saat masuk siaran: foto host diburamkan + garis kemajuan bergerak. */
/** note: keterangan kecil di bawah garis (muncul bila menunggu terlalu lama) */
export function LiveLoading({ avatar, note }: { avatar?: string | null; note?: string | null }) {
  const x = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(x, { toValue: 1, duration: 1400, easing: Easing.inOut(Easing.quad), useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [x]);
  const w = 260;
  return (
    <View style={[StyleSheet.absoluteFill, s.wrap]} pointerEvents="none">
      {avatar ? <Image source={{ uri: avatar }} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={40} /> : null}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.35)' }]} />
      <View style={[s.track, { width: w }]}>
        <Animated.View style={[s.bar, { transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [-w * 0.4, w] }) }] }]} />
      </View>
      {note ? <Text style={s.note}>{note}</Text> : null}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { backgroundColor: '#0B0714', alignItems: 'center', justifyContent: 'center' },
  track: { height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.25)', overflow: 'hidden' },
  note: { color: 'rgba(255,255,255,0.85)', fontSize: 13, textAlign: 'center', marginTop: 16, paddingHorizontal: 32 },
  bar: { width: '40%', height: 5, borderRadius: 3, backgroundColor: '#A78BFA' },
});
