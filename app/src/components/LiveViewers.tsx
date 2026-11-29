import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { Avatar } from '@/components/ui';
import type { LiveViewer } from '@/lib/types';

/** Penonton live: tiga avatar terakhir + jumlah. Ketuk untuk membuka daftar lengkap. */
export function LiveViewers({ count, list }: { count: number; list: LiveViewer[] }) {
  const [open, setOpen] = useState(false);
  const top = list.slice(-3).reverse();
  return (
    <>
      <Pressable onPress={() => setOpen(true)} style={s.pill} hitSlop={6}>
        {top.map((v, i) => (
          <View key={v.id} style={[s.av, i > 0 && { marginLeft: -9 }]}>
            <Avatar uri={v.avatarUrl} name={v.displayName} size={24} />
          </View>
        ))}
        <Ionicons name="eye" size={13} color="#fff" style={{ marginLeft: top.length ? 8 : 0 }} />
        <Text style={s.count}>{count}</Text>
      </Pressable>
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={s.backdrop} onPress={() => setOpen(false)} />
        <View style={s.sheet}>
          <Text style={s.title}>Penonton ({count})</Text>
          {list.length ? (
            <FlatList
              data={[...list].reverse()}
              keyExtractor={(v) => String(v.id)}
              renderItem={({ item }) => (
                <View style={s.row}>
                  <Avatar uri={item.avatarUrl} name={item.displayName} size={36} />
                  <Text style={s.name} numberOfLines={1}>
                    {item.displayName}
                  </Text>
                </View>
              )}
            />
          ) : (
            <Text style={s.empty}>Belum ada penonton</Text>
          )}
        </View>
      </Modal>
    </>
  );
}

const s = StyleSheet.create({
  pill: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.4)', paddingHorizontal: 6, height: 32, borderRadius: 16 },
  av: { borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.8)', borderRadius: 14 },
  count: { color: '#fff', fontSize: 12, fontWeight: '400', marginLeft: 4, marginRight: 4 },
  backdrop: { flex: 1 },
  sheet: { backgroundColor: '#1A1230', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 16, maxHeight: '55%', minHeight: 200 },
  title: { color: '#fff', fontSize: 14, fontWeight: '500', marginBottom: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  name: { color: '#fff', fontSize: 13, fontWeight: '400', flex: 1 },
  empty: { color: 'rgba(255,255,255,0.6)', fontSize: 12, fontWeight: '400', textAlign: 'center', marginTop: 30 },
});
