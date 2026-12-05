import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { DarkStatus } from '@/components/DarkStatus';
import { Text } from '@/components/I18nText';
import { Avatar, Empty, Loading, ScreenHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { usePalette, type Palette } from '@/lib/palette';
import { radius } from '@/lib/theme';

interface Followed {
  id: number;
  displayName: string;
  avatarUrl: string | null;
  countryCode: string | null;
  verified: boolean;
  liveId: number | null;
}

// Daftar host yang kamu ikuti; yang sedang live tampil paling atas dan bisa langsung ditonton
export default function Following() {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const [list, setList] = useState<Followed[] | null>(null);

  const load = useCallback(() => {
    api.get<Followed[]>('/api/users/following').then(setList).catch(() => setList([]));
  }, []);
  useFocusEffect(load);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <DarkStatus />
      <ScreenHeader dark={colors.dark} title="Mengikuti" small />
      {list === null ? (
        <Loading />
      ) : (
        <FlatList
          data={list}
          keyExtractor={(h) => String(h.id)}
          contentContainerStyle={{ padding: 16, gap: 10 }}
          ListEmptyComponent={<Empty dark={colors.dark} icon="heart-outline" title="Belum mengikuti siapa pun" subtitle="Host yang kamu ikuti akan muncul di sini" />}
          renderItem={({ item }) => (
            <Pressable onPress={() => router.push({ pathname: '/host/[id]', params: { id: String(item.id) } })} style={({ pressed }) => [s.row, pressed && { opacity: 0.75 }]}>
              <Avatar uri={item.avatarUrl} name={item.displayName} size={46} />
              <View style={{ flex: 1 }}>
                <View style={s.nameRow}>
                  <Text style={s.name} numberOfLines={1}>
                    {item.displayName}
                  </Text>
                  {item.verified ? <Ionicons name="checkmark-circle" size={15} color="#3B82F6" /> : null}
                </View>
                <Text style={s.sub}>ID {item.id}{item.countryCode ? ` · ${item.countryCode}` : ''}</Text>
              </View>
              {item.liveId ? (
                <Pressable onPress={() => router.push({ pathname: '/live/[id]', params: { id: String(item.liveId) } })} hitSlop={8} style={s.live}>
                  <Ionicons name="radio" size={13} color="#fff" />
                  <Text style={s.liveText}>LIVE</Text>
                </Pressable>
              ) : (
                <Ionicons name="chevron-forward" size={18} color={colors.textDim} />
              )}
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.surface, borderRadius: radius.md, padding: 12 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  name: { fontSize: 14, fontWeight: '600', color: colors.text, flexShrink: 1 },
  sub: { fontSize: 12, color: colors.textDim, marginTop: 2 },
  live: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 11, height: 28, borderRadius: radius.pill, backgroundColor: '#E0314B' },
  liveText: { color: '#fff', fontWeight: '700', fontSize: 11 },
});
