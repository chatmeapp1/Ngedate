import { StyleSheet, View } from 'react-native';
import { Diamond } from '@/components/ui';
import { Text } from '@/components/I18nText';
import { compact } from '@/lib/format';
import type { LiveStats } from '@/lib/types';

/** Dua chip kecil di bawah pil host: peringkat per jam dan total diamond host dari siaran ini. */
export function LiveStatsRow({ stats, top, left = 12 }: { stats: LiveStats | null; top: number; left?: number }) {
  if (!stats) return null;
  return (
    <View pointerEvents="none" style={[s.row, { top, left }]}>
      <View style={s.chip}>
        <Text style={s.text}>🏅 {stats.hourRank ? `Peringkat ${stats.hourRank}` : 'Per jam –'}</Text>
      </View>
      <View style={s.chip}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}><Diamond size={13} /><Text style={s.text}>{compact(stats.giftDiamonds)}</Text></View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  row: { position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: 6, zIndex: 5 },
  chip: { backgroundColor: 'rgba(0,0,0,0.4)', paddingHorizontal: 8, height: 20, borderRadius: 10, justifyContent: 'center' },
  text: { color: '#fff', fontSize: 10.5, fontWeight: '500' },
});
