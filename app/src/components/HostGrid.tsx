import { router } from 'expo-router';
import type { ReactElement } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, View } from 'react-native';
import { HostCard } from '@/components/HostCard';
import { Empty } from '@/components/ui';
import { openChat } from '@/lib/openChat';
import { usePresence } from '@/lib/usePresence';
import { colors } from '@/lib/theme';
import type { Host } from '@/lib/types';

// Grid host 2 kolom yang dipakai di beranda, pencarian, dan halaman negara
export function HostGrid({
  hosts,
  loading,
  refreshing,
  error,
  onRefresh,
  onEndReached,
  header,
  emptyText = 'Belum ada host',
  bottomInset = 16,
  onScroll,
  liveMode,
  dark,
}: {
  hosts: Host[];
  loading: boolean;
  refreshing: boolean;
  error?: string | null;
  onRefresh: () => void;
  onEndReached: () => void;
  header?: ReactElement;
  emptyText?: string;
  bottomInset?: number;
  onScroll?: (y: number) => void;
  /** tab Live: kartu tanpa tombol pesan, judul live menggantikan harga */
  liveMode?: boolean;
  /** beranda ungu gelap */
  dark?: boolean;
}) {
  const presence = usePresence(hosts.map((h) => h.id));
  // Jumlah ganjil: tambahkan kotak kosong supaya kartu terakhir tidak melebar penuh
  const data: (Host | null)[] = hosts.length % 2 ? [...hosts, null] : hosts;
  return (
    <FlatList
      data={data}
      keyExtractor={(h, i) => (h ? String(h.id) : `spacer${i}`)}
      numColumns={2}
      columnWrapperStyle={{ gap: 12, paddingHorizontal: 16 }}
      contentContainerStyle={{ gap: 12, paddingBottom: bottomInset }}
      ListHeaderComponent={header}
      onEndReached={onEndReached}
      onEndReachedThreshold={0.6}
      onScroll={onScroll ? (e) => onScroll(e.nativeEvent.contentOffset.y) : undefined}
      scrollEventThrottle={32}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} colors={[colors.primary]} />}
      renderItem={({ item }) =>
        item === null ? (
          <View style={{ flex: 1 }} />
        ) : (
        <HostCard
          host={item}
          liveMode={liveMode}
          small={dark}
          online={presence[item.id]}
          onPress={() => router.push({ pathname: '/host/[id]', params: { id: String(item.id) } })}
          onMessage={() => openChat(item.id)}
        />
        )
      }
      ListEmptyComponent={
        loading ? null : error ? <Empty dark={dark} icon="cloud-offline-outline" title={error} subtitle="Tarik ke bawah untuk mencoba lagi" /> : <Empty dark={dark} icon="people-outline" title={emptyText} />
      }
      ListFooterComponent={loading ? <View style={{ paddingVertical: 20 }}><ActivityIndicator color={colors.primary} /></View> : null}
    />
  );
}
