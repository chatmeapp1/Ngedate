import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { GiftIcon } from '@/components/GiftIcon';
import type { LiveChallenge } from '@/lib/types';

const F = { regular: 'Poppins-Regular' };

/**
 * Daftar gift tantangan host di room live (kiri layar): ikon gift + teks tantangan.
 * Penonton mengetuk satu baris untuk membuka daftar gift dengan gift itu sudah terpilih.
 */
export function LiveChallengeList({ items, top, left = 12, onPick }: { items: LiveChallenge[]; top: number; left?: number; onPick?: (c: LiveChallenge) => void }) {
  if (!items.length) return null;
  return (
    <View pointerEvents="box-none" style={[s.wrap, { top, left }]}>
      <ScrollView style={s.panel} showsVerticalScrollIndicator={false} nestedScrollEnabled>
        {items.map((c, i) => (
          <Pressable key={c.id} onPress={() => onPick?.(c)} disabled={!onPick} style={[s.row, i > 0 && s.sep]}>
            <GiftIcon icon={c.icon} imageUrl={c.imageUrl} size={22} />
            <Text style={s.text} numberOfLines={2}>
              {c.text}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { position: 'absolute', width: 168, maxHeight: 190 },
  panel: { backgroundColor: 'rgba(20,14,40,0.38)', borderRadius: 10 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 5, paddingHorizontal: 8, gap: 8 },
  sep: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.25)' },
  text: { flex: 1, color: '#fff', fontFamily: F.regular, fontSize: 11.5, lineHeight: 15 },
});
