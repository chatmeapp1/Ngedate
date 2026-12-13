import { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { number } from '@/lib/format';
import { onRealtime } from '@/lib/realtime';

const SHOW_MS = 3800;

/** Popup singkat saat server memberi "Bonus beruntung" dari game (event game:bonus). */
export function GameBonusToast() {
  const [amount, setAmount] = useState(0);
  const fade = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () =>
      onRealtime<{ amount: number }>('game:bonus', (e) => {
        const n = Math.floor(Number(e?.amount) || 0);
        if (n <= 0) return;
        setAmount(n);
        fade.setValue(0);
        Animated.spring(fade, { toValue: 1, useNativeDriver: true, friction: 6 }).start();
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          Animated.timing(fade, { toValue: 0, duration: 300, useNativeDriver: true }).start(() => setAmount(0));
        }, SHOW_MS);
      }),
    [fade]
  );

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  if (!amount) return null;
  const scale = fade.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1] });
  return (
    <View pointerEvents="none" style={s.wrap}>
      <Animated.View style={[s.card, { opacity: fade, transform: [{ scale }] }]}>
        <Text style={s.icon}>🍀</Text>
        <Text style={s.title}>Bonus beruntung!</Text>
        <Text style={s.amount}>+{number(amount)} koin</Text>
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', zIndex: 999, elevation: 999 },
  card: { backgroundColor: 'rgba(30,12,60,0.92)', borderRadius: 18, borderWidth: 1.5, borderColor: '#FDE047', paddingHorizontal: 28, paddingVertical: 16, alignItems: 'center', minWidth: 200 },
  icon: { fontSize: 34 },
  title: { color: '#fff', fontSize: 15, fontWeight: '600', marginTop: 4 },
  amount: { color: '#FDE047', fontSize: 22, fontWeight: '700', marginTop: 2 },
});
