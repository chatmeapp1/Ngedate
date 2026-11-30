import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { LinearGradient } from 'expo-linear-gradient';
import { Coin } from '@/components/ui';
import { number } from '@/lib/format';
import { setJackpotWinListener } from '@/lib/giftFx';

type Win = { winCoins: number; hits: number; bestMult: number; count: number };

/** Banner "+X koin" saat Lucky Gift menang. Dipasang sekali di root layout. */
export function JackpotWin() {
  const [win, setWin] = useState<Win | null>(null);
  const anim = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setJackpotWinListener((w) => {
      setWin(w);
      anim.setValue(0);
      Animated.timing(anim, { toValue: 1, duration: 260, easing: Easing.out(Easing.back(1.6)), useNativeDriver: true }).start();
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        Animated.timing(anim, { toValue: 0, duration: 300, useNativeDriver: true }).start(() => setWin(null));
      }, 2600);
    });
    return () => {
      setJackpotWinListener(null);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [anim]);

  if (!win) return null;
  const big = win.bestMult >= 50;
  return (
    <View pointerEvents="none" style={s.wrap}>
      <Animated.View style={{ opacity: anim, transform: [{ scale: anim.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }] }}>
        <LinearGradient colors={big ? ['#F59E0B', '#EF4444'] : ['#A855F7', '#EC4899']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.pill}>
          <Text style={s.title}>{big ? '🎉 JACKPOT!' : '🍀 Menang!'}</Text>
          <View style={s.row}>
            <Coin size={20} />
            <Text style={s.amount}>+{number(win.winCoins)}</Text>
          </View>
          <Text style={s.sub}>
            terbesar x{win.bestMult}
            {win.count > 1 ? ` · ${win.hits} dari ${win.count} undian menang` : ''}
          </Text>
        </LinearGradient>
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', zIndex: 60 },
  pill: { paddingHorizontal: 26, paddingVertical: 14, borderRadius: 22, alignItems: 'center', minWidth: 190 },
  title: { color: '#fff', fontWeight: '800', fontSize: 15 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, marginVertical: 2 },
  amount: { color: '#fff', fontWeight: '900', fontSize: 28 },
  sub: { color: 'rgba(255,255,255,.92)', fontSize: 12, fontWeight: '600' },
});
