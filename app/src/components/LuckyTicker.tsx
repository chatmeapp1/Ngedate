import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { number } from '@/lib/format';
import { onRealtime } from '@/lib/realtime';

type Row = { uid: number; name: string; total: number; at: number };
const KEEP_MS = 3500; // pil hilang setelah tidak ada kemenangan baru dari orang yang sama
const RUN_MS = 6000; // kemenangan beruntun dari orang yang sama dalam jeda ini dijumlahkan

/** Pil kecil sementara untuk kemenangan Lucky yang kecil: "🍀 Meow +500". Tidak masuk obrolan; satu pil per pengirim (total diperbarui), maksimal 3. */
export function LuckyTicker({ liveId, bottom }: { liveId: number; bottom: number }) {
  const [rows, setRows] = useState<Row[]>([]);

  useEffect(
    () =>
      onRealtime<{ id: number; from: { id: number; displayName: string }; win: number }>('live:luckywin', (e) => {
        if (e.id !== liveId) return;
        const now = Date.now();
        setRows((cur) => {
          const prev = cur.find((r) => r.uid === e.from.id);
          const total = prev && now - prev.at < RUN_MS ? prev.total + e.win : e.win;
          return [...cur.filter((r) => r.uid !== e.from.id), { uid: e.from.id, name: e.from.displayName, total, at: now }].slice(-3);
        });
      }),
    [liveId]
  );

  useEffect(() => {
    if (!rows.length) return;
    const t = setInterval(() => setRows((cur) => cur.filter((r) => Date.now() - r.at < KEEP_MS)), 500);
    return () => clearInterval(t);
  }, [rows.length]);

  if (!rows.length) return null;
  return (
    <View pointerEvents="none" style={[s.wrap, { bottom }]}>
      {rows.map((r) => (
        <View key={r.uid} style={s.pill}>
          <Text style={s.text} numberOfLines={1}>
            🍀 <Text style={s.name}>{r.name}</Text> <Text style={s.win}>+{number(r.total)}</Text>
          </Text>
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { position: 'absolute', left: 12, gap: 4, alignItems: 'flex-start' },
  pill: { backgroundColor: 'rgba(20,12,36,0.62)', borderRadius: 12, borderWidth: 0.8, borderColor: 'rgba(253,230,138,0.45)', paddingHorizontal: 9, paddingVertical: 3, maxWidth: 220 },
  text: { color: '#fff', fontSize: 11.5, fontWeight: '400' },
  name: { color: '#7DD3FC', fontWeight: '500' },
  win: { color: '#FDE047', fontWeight: '600' },
});
