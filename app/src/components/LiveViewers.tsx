import { useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, View } from 'react-native';
import { LevelBadge, VipBadge } from '@/components/Badges';
import { FramedAvatar } from '@/components/FramedAvatar';
import { Text } from '@/components/I18nText';
import { Avatar, Diamond } from '@/components/ui';
import { compact } from '@/lib/format';
import { LiveMiniProfile } from '@/components/LiveMiniProfile';
import type { LiveViewer } from '@/lib/types';

const RANK_COLORS = ['#FBBF24', '#93C5FD', '#FB923C'];

/**
 * Penonton live: tiga avatar teratas + jumlah. Ketuk untuk membuka daftar lengkap: peringkat kontribusi gift,
 * avatar berbingkai, lencana level + VIP, nama, dan kontribusi (host: diamond yang ia terima, penonton: koin).
 */
export function LiveViewers({ liveId, count, list, unit = 'coin' }: { liveId: number; count: number; list: LiveViewer[]; unit?: 'coin' | 'diamond' }) {
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<number | null>(null); // penonton yang profil mininya dibuka
  const top = list.slice(0, 3);
  return (
    <>
      <Pressable onPress={() => setOpen(true)} style={s.pill} hitSlop={6}>
        {top.map((v, i) => (
          <View key={v.id} style={[s.av, i > 0 && { marginLeft: -8 }]}>
            <Avatar uri={v.avatarUrl} name={v.displayName} size={24} />
          </View>
        ))}
        <View style={[s.cnt, top.length > 0 && { marginLeft: -6 }]}>
          <Text style={s.count}>{compact(count)}</Text>
        </View>
      </Pressable>
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={s.backdrop} onPress={() => setOpen(false)} />
        <View style={s.sheet}>
          <Text style={s.title}>Penonton ({count})</Text>
          {list.length ? (
            <FlatList
              data={list}
              keyExtractor={(v) => String(v.id)}
              renderItem={({ item, index }) => (
                <Pressable style={s.row} onPress={() => setSel(item.id)}>
                  <Text style={[s.rank, { color: RANK_COLORS[index] ?? 'rgba(255,255,255,0.6)' }]}>{index + 1}</Text>
                  <FramedAvatar uri={item.avatarUrl} name={item.displayName} size={38} vip={item.vip ?? 0} checkinFrame={item.checkinFrame ?? 0} worn={item.frameChoice} />
                  <View style={s.info}>
                    <View style={s.badges}>
                      {item.level != null ? <LevelBadge level={item.level} size={13} style={{ alignSelf: 'center' }} /> : null}
                      {item.vip ? <VipBadge vip={item.vip} size={15.5} /> : null}
                    </View>
                    <Text style={s.name} numberOfLines={1}>
                      {item.displayName}
                    </Text>
                  </View>
                  <View style={s.contrib}>
                    <Text style={s.contribText}>{compact(item.contribution ?? 0)}</Text>
                    <Text style={s.contribUnit}>{unit === 'diamond' ? <Diamond size={12} /> : 'koin'}</Text>
                  </View>
                </Pressable>
              )}
            />
          ) : (
            <Text style={s.empty}>Belum ada penonton</Text>
          )}
          <LiveMiniProfile liveId={liveId} userId={sel} onClose={() => setSel(null)} canOpenFull={unit === 'diamond'} />
          <Text style={s.foot}>{unit === 'diamond' ? 'Angka ini adalah diamond yang kamu terima dari tiap penonton di siaran ini.' : 'Peringkat berdasarkan koin gift di siaran ini.'}</Text>
        </View>
      </Modal>
    </>
  );
}

const s = StyleSheet.create({
  pill: { flexDirection: 'row', alignItems: 'center' },
  cnt: { minWidth: 24, height: 24, paddingHorizontal: 5, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.5)', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.8)', alignItems: 'center', justifyContent: 'center' },
  av: { borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.8)', borderRadius: 14 },
  count: { color: '#fff', fontSize: 10, fontWeight: '500' },
  backdrop: { flex: 1 },
  sheet: { backgroundColor: '#1A1230', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 16, maxHeight: '65%', minHeight: 220 },
  title: { color: '#fff', fontSize: 14, fontWeight: '500', marginBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9 },
  rank: { width: 20, textAlign: 'center', fontSize: 15, fontWeight: '600' },
  info: { flex: 1, gap: 3, marginLeft: 4 },
  badges: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  name: { color: '#fff', fontSize: 13, fontWeight: '400' },
  contrib: { alignItems: 'flex-end' },
  contribText: { color: '#FDE047', fontSize: 15, fontWeight: '600' },
  contribUnit: { color: 'rgba(255,255,255,0.6)', fontSize: 10, fontWeight: '400' },
  empty: { color: 'rgba(255,255,255,0.6)', fontSize: 12, fontWeight: '400', textAlign: 'center', marginTop: 30 },
  foot: { color: 'rgba(255,255,255,0.5)', fontSize: 11, fontWeight: '400', textAlign: 'center', marginTop: 8 },
});
