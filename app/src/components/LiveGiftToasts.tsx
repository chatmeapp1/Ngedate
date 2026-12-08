import { StyleSheet, View } from 'react-native';
import { Diamond } from '@/components/ui';
import { Text } from '@/components/I18nText';
import { GiftIcon } from '@/components/GiftIcon';
import { compact } from '@/lib/format';
import type { GiftNote } from '@/lib/useLiveRoom';

/** Pemberitahuan gift di dalam layar live: siapa kirim apa, plus nilainya (host: diamond, penonton: koin). */
export function LiveGiftToasts({ notes, top }: { notes: GiftNote[]; top: number }) {
  if (!notes.length) return null;
  return (
    <View pointerEvents="none" style={[s.wrap, { top }]}>
      {notes.map((n) => (
        <View key={n.key} style={s.pill}>
          <View style={{ flex: 1 }}>
            <Text style={s.from} numberOfLines={1}>
              {n.from}
            </Text>
            <Text style={s.sub} numberOfLines={1}>
              {'diamonds' in n.value ? <>+{compact(n.value.diamonds)} <Diamond size={13} /></> : `${compact(n.value.coins)} koin`}
            </Text>
          </View>
          <GiftIcon icon={n.icon} imageUrl={n.imageUrl} size={34} />
          <Text style={s.count}>x{n.count}</Text>
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { position: 'absolute', left: 12, gap: 6, width: 210 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(124,58,237,0.85)', borderRadius: 26, paddingLeft: 14, paddingRight: 12, paddingVertical: 4 },
  from: { color: '#fff', fontSize: 12, fontWeight: '500' },
  sub: { color: '#FDE68A', fontSize: 10, fontWeight: '400' },
  count: { color: '#FDE047', fontSize: 16, fontWeight: '600' },
});
