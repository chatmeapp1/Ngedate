import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { number } from '@/lib/format';
import { onLuckyResult } from '@/lib/luckyFx';

const IDLE_MS = 20_000;

/** Satu baris ringkasan pribadi di obrolan: "Kamu mengirim N Lucky 1000, menang total X koin". Hanya terlihat oleh pengirim; diperbarui, bukan ditambah. */
export function LuckySummary() {
  const [sum, setSum] = useState<{ name: string; count: number; win: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () =>
      onLuckyResult((r) => {
        setSum((cur) => (cur && cur.name === r.giftName ? { name: cur.name, count: cur.count + r.count, win: cur.win + r.win } : { name: r.giftName, count: r.count, win: r.win }));
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setSum(null), IDLE_MS);
      }),
    []
  );
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );
  if (!sum) return null;
  return (
    <View style={s.bubble}>
      <Text style={s.text}>
        Kamu mengirim {number(sum.count)} {sum.name}
        {sum.win > 0 ? `, menang total ${number(sum.win)} koin` : ', belum menang'}
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  bubble: { alignSelf: 'flex-start', backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 14, paddingHorizontal: 11, paddingVertical: 6, marginBottom: 5, maxWidth: '90%' },
  text: { color: '#fff', fontSize: 13, fontWeight: '500' },
});
