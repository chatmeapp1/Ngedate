import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';

/**
 * Pil pengumuman host di kanan atas layar live (mis. "🚻 Ke toilet sebentar"): masuk dari kanan, titik kuning berkedip,
 * hilang sendiri saat waktunya habis atau saat host menghapusnya.
 */
export function LiveNotePill({ note, top }: { note: { text: string; until: string | null } | null | undefined; top: number }) {
  const [now, setNow] = useState(Date.now());
  const slide = useRef(new Animated.Value(0)).current;
  const blink = useRef(new Animated.Value(1)).current;
  const text = note?.text ?? '';
  const until = note?.until ? new Date(note.until).getTime() : null;
  const active = !!text && (until === null || until > now);

  useEffect(() => {
    if (until === null) return;
    const ms = until - Date.now();
    if (ms <= 0) {
      setNow(Date.now());
      return;
    }
    const t = setTimeout(() => setNow(Date.now()), ms + 200);
    return () => clearTimeout(t);
  }, [until, text]);

  useEffect(() => {
    if (!active) return;
    slide.setValue(0);
    Animated.spring(slide, { toValue: 1, friction: 7, tension: 90, useNativeDriver: true }).start();
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(blink, { toValue: 0.25, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(blink, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [active, text, slide, blink]);

  if (!active) return null;
  return (
    <View pointerEvents="none" style={[s.wrap, { top }]}>
      <Animated.View style={{ opacity: slide, transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [90, 0] }) }] }}>
        <LinearGradient colors={['rgba(70,28,110,0.88)', 'rgba(32,16,64,0.88)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.pill}>
          <Animated.View style={[s.dot, { opacity: blink }]} />
          <Text style={s.text} numberOfLines={2}>
            {text}
          </Text>
        </LinearGradient>
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { position: 'absolute', right: 10, alignItems: 'flex-end', zIndex: 40 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 7, maxWidth: 220, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 16, borderWidth: 1, borderColor: 'rgba(245,196,81,0.75)', shadowColor: '#F5C451', shadowOpacity: 0.45, shadowRadius: 7, shadowOffset: { width: 0, height: 0 }, elevation: 5 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#FCD34D' },
  text: { color: '#fff', fontSize: 12, fontWeight: '500', flexShrink: 1 },
});
