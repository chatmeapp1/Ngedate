import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@/components/I18nText';
import { Avatar } from '@/components/ui';
import { api } from '@/lib/api';
import { colors } from '@/lib/theme';
import type { Conversation } from '@/lib/types';

function time(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString() ? d.toTimeString().slice(0, 5) : `${d.getDate()}/${d.getMonth() + 1}`;
}

/** Daftar pesan pribadi dari dalam ruang live (bottom sheet). Ketuk percakapan untuk membukanya; live tetap berjalan di belakang. */
export function LiveMessagesSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const [list, setList] = useState<Conversation[] | null>(null);

  useEffect(() => {
    if (!visible) return;
    api.get<Conversation[]>('/api/conversations').then(setList).catch(() => setList([]));
  }, [visible]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={s.backdrop} onPress={onClose} />
      <View style={[s.sheet, { paddingBottom: insets.bottom + 8 }]}>
        <View style={s.handle} />
        <View style={s.head}>
          <Text style={s.title}>Pesan</Text>
          <Pressable onPress={onClose} hitSlop={10}>
            <Ionicons name="close" size={22} color={colors.textSub} />
          </Pressable>
        </View>
        {!list ? (
          <ActivityIndicator color={colors.primary} style={{ marginVertical: 50 }} />
        ) : !list.length ? (
          <View style={s.empty}>
            <Ionicons name="chatbubbles-outline" size={34} color={colors.textDim} />
            <Text style={s.emptyText}>Belum ada percakapan</Text>
          </View>
        ) : (
          <FlatList
            data={list}
            keyExtractor={(c) => String(c.id)}
            style={{ maxHeight: 380 }}
            renderItem={({ item }) => (
              <Pressable
                style={({ pressed }) => [s.row, pressed && { backgroundColor: colors.surfaceAlt }]}
                onPress={() => {
                  onClose();
                  router.push({ pathname: '/chat/[id]', params: { id: String(item.id) } });
                }}
              >
                <Avatar uri={item.peer?.avatarUrl} name={item.peer?.displayName} size={42} />
                <View style={{ flex: 1 }}>
                  <Text style={s.name} numberOfLines={1}>
                    {item.peer?.displayName ?? 'Pengguna'}
                  </Text>
                  <Text style={s.preview} numberOfLines={1}>
                    {item.lastMessagePreview ?? 'Mulai percakapan'}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <Text style={s.time}>{time(item.lastMessageAt)}</Text>
                  {item.unread > 0 ? (
                    <View style={s.badge}>
                      <Text style={s.badgeText}>{item.unread > 99 ? '99+' : item.unread}</Text>
                    </View>
                  ) : null}
                </View>
              </Pressable>
            )}
          />
        )}
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' },
  sheet: { backgroundColor: colors.surface, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 14, paddingTop: 8 },
  handle: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: colors.border, marginBottom: 8 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  title: { fontSize: 16, fontWeight: '500', color: colors.text },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, paddingHorizontal: 4, borderRadius: 12 },
  name: { fontSize: 14, fontWeight: '500', color: colors.text },
  preview: { fontSize: 12, color: colors.textDim, marginTop: 1 },
  time: { fontSize: 11, color: colors.textDim },
  badge: { minWidth: 18, height: 18, borderRadius: 9, backgroundColor: '#EF4444', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: '600' },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 40 },
  emptyText: { color: colors.textDim, fontSize: 13 },
});
