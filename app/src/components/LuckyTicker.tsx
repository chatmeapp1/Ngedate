import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from '@/components/I18nText';
import { number } from '@/lib/format';
import { onRealtime } from '@/lib/realtime';

const PLATE = require('../../assets/live/lucky-plate.webp');
const PLATE_W = 236;
const PLATE_H = Math.round((PLATE_W * 465) / 1125);
const SWEEP_MS = 5200; // lama satu pelat melintas dari kanan layar sampai keluar di kiri
const MAX_ROWS = 3;

type Row = { key: string; name: string; win: number };

/** Satu pelat kemenangan Lucky: muncul dari kanan layar, meluncur ke kiri, lalu hilang. */
function Plate({ row, width, onDone }: { row: Row; width: number; onDone: (key: string) => void }) {
  const x = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(x, { toValue: 1, duration: SWEEP_MS, easing: Easing.linear, useNativeDriver: true }).start(({ finished }) => {
      if (finished) onDone(row.key);
    });
  }, [x, row.key, onDone]);
  const translateX = x.interpolate({ inputRange: [0, 1], outputRange: [width, -PLATE_W] });
  return (
    <Animated.View style={[s.plate, { transform: [{ translateX }] }]}>
      <Image source={PLATE} style={StyleSheet.absoluteFill} contentFit="fill" />
      <View style={s.body}>
        <Text style={s.name} numberOfLines={1}>
          🍀 {row.name}
        </Text>
        <Text style={s.win}>+{number(row.win)}</Text>
      </View>
    </Animated.View>
  );
}

/** Kemenangan Lucky yang kecil: pelat bergambar yang meluncur dari kanan ke kiri. Tidak masuk obrolan; maksimal 3 pelat bersamaan. */
export function LuckyTicker({ liveId, bottom }: { liveId: number; bottom: number }) {
  const { width } = useWindowDimensions();
  const [rows, setRows] = useState<Row[]>([]);
  const seq = useRef(0);

  useEffect(
    () =>
      onRealtime<{ id: number; from: { id: number; displayName: string }; win: number }>('live:luckywin', (e) => {
        if (e.id !== liveId) return;
        const key = `${e.from.id}-${++seq.current}`;
        setRows((cur) => [...cur, { key, name: e.from.displayName, win: e.win }].slice(-MAX_ROWS));
      }),
    [liveId]
  );

  const done = useRef((key: string) => setRows((cur) => cur.filter((r) => r.key !== key))).current;

  if (!rows.length) return null;
  return (
    <View pointerEvents="none" style={[s.wrap, { bottom }]}>
      {rows.map((r) => (
        <Plate key={r.key} row={r} width={width} onDone={done} />
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, gap: -10, alignItems: 'flex-start' },
  plate: { width: PLATE_W, height: PLATE_H },
  body: { ...StyleSheet.absoluteFillObject, paddingTop: PLATE_H * 0.3, paddingBottom: PLATE_H * 0.2, paddingHorizontal: PLATE_W * 0.14, alignItems: 'center', justifyContent: 'center' },
  name: { color: '#fff', fontSize: 12, fontWeight: '500', textShadowColor: 'rgba(60,0,90,0.8)', textShadowRadius: 3 },
  win: { color: '#FDE047', fontSize: 17, fontWeight: '700', marginTop: 1, textShadowColor: 'rgba(60,0,90,0.8)', textShadowRadius: 3 },
});
