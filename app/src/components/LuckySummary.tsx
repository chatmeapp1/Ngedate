import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { number } from '@/lib/format';
import { onLuckyResult } from '@/lib/luckyFx';
import { onRealtime } from '@/lib/realtime';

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

type Row = { name: string; gift: string; count: number; win: number; at: number };

/** App host: ringkasan Lucky Gift per pengirim ("Meow mengirim 45 Lucky 50, menang total 4.100 koin"); satu baris per pengirim dan gift, diperbarui, hilang setelah 20 detik tanpa aktivitas. */
export function LuckySummaryHost({ liveId }: { liveId: number }) {
  const [rows, setRows] = useState<Record<string, Row>>({});

  useEffect(
    () =>
      onRealtime<{ id: number; from: { id: number; displayName: string }; giftName: string; count: number; win: number }>('live:luckysum', (e) => {
        if (e.id !== liveId) return;
        const key = `${e.from.id}|${e.giftName}`;
        setRows((cur) => {
          const prev = cur[key];
          return { ...cur, [key]: { name: e.from.displayName, gift: e.giftName, count: (prev?.count ?? 0) + e.count, win: (prev?.win ?? 0) + e.win, at: Date.now() } };
        });
      }),
    [liveId]
  );
  useEffect(() => {
    const t = setInterval(() => {
      setRows((cur) => {
        const keep = Object.entries(cur).filter(([, r]) => Date.now() - r.at < IDLE_MS);
        return keep.length === Object.keys(cur).length ? cur : Object.fromEntries(keep);
      });
    }, 2000);
    return () => clearInterval(t);
  }, []);

  const list = Object.values(rows).sort((a, b) => a.at - b.at).slice(-3);
  if (!list.length) return null;
  return (
    <>
      {list.map((r) => (
        <View key={r.name + r.gift} style={s.bubble}>
          <Text style={s.text}>
            {r.name} mengirim {number(r.count)} {r.gift}
            {r.win > 0 ? `, menang total ${number(r.win)} koin` : ', belum menang'}
          </Text>
        </View>
      ))}
    </>
  );
}
