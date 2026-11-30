import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HostGrid } from '@/components/HostGrid';
import { MemberGrid } from '@/components/MemberGrid';
import { HomeBanner } from '@/components/HomeBanner';
import { RegionCard } from '@/components/RegionCard';
import { Chip, Coin } from '@/components/ui';
import { useAuth } from '@/context/auth';
import { api } from '@/lib/api';
import { compact } from '@/lib/format';
import { colors, gradients, radius } from '@/lib/theme';
import type { HostTab, RegionCount, RegionKey, User } from '@/lib/types';
import { useHosts } from '@/lib/useHosts';

const TABS: { key: HostTab; label: string; icon: 'globe-outline' | 'flame-outline' | 'flash-outline' | 'radio-button-on' | 'videocam-outline' }[] = [
  { key: 'all', label: 'Semua', icon: 'globe-outline' },
  { key: 'live', label: 'Live', icon: 'videocam-outline' },
  { key: 'popular', label: 'Populer', icon: 'flame-outline' },
  { key: 'new', label: 'Baru', icon: 'flash-outline' },
  { key: 'online', label: 'Online', icon: 'radio-button-on' },
];

// 6 wilayah selalu tampil, walaupun belum ada host
const EMPTY_REGIONS: RegionCount[] = (['asia', 'arab', 'india', 'latino', 'afrika', 'barat'] as RegionKey[]).map((key) => ({
  key,
  count: 0,
  coverUrl: null,
}));

export default function Home() {
  const insets = useSafeAreaInsets();
  const { user, refreshMe } = useAuth();
  const [tab, setTab] = useState<HostTab>('all');
  const [regions, setRegions] = useState<RegionCount[]>(EMPTY_REGIONS);
  // Akun host melihat pengguna pria; akun pria melihat host wanita
  const isHost = user?.role === 'host';
  const list = useHosts({ tab, enabled: !isHost });
  const members = useHosts<User>({ tab: tab === 'popular' ? 'all' : tab, path: '/api/members', enabled: isHost });

  // Tab Live: segarkan diam-diam tiap 8 detik supaya kartu muncul saat host mulai live dan hilang saat berakhir
  const reloadList = list.reload;
  useEffect(() => {
    if (isHost || tab !== 'live') return;
    const t = setInterval(() => reloadList(false, true), 8000);
    return () => clearInterval(t);
  }, [isHost, tab, reloadList]);

  const loadRegions = useCallback(() => {
    if (isHost) return;
    api.get<RegionCount[]>('/api/hosts/regions').then(setRegions).catch(() => {});
  }, [isHost]);

  useFocusEffect(
    useCallback(() => {
      loadRegions();
      refreshMe();
    }, [loadRegions, refreshMe])
  );

  const header = (
    <View>
      <LinearGradient colors={gradients.header} style={[s.hero, { paddingTop: insets.top + 12 }]}>
        <View style={s.titleRow}>
          <Text style={s.title}>Amora</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {isHost ? null : (
              <Pressable style={s.coins} onPress={() => router.push('/wallet')}>
                <Coin size={18} />
                <Text style={s.coinsText}>{compact(user?.coins ?? 0)}</Text>
              </Pressable>
            )}
            {isHost ? (
              <Pressable style={s.iconBtn} onPress={() => router.push('/live/host')} hitSlop={8}>
                <Ionicons name="videocam" size={22} color={colors.primary} />
              </Pressable>
            ) : null}
            <Pressable style={s.iconBtn} onPress={() => router.push('/rankings')} hitSlop={8}>
              <MaterialCommunityIcons name="trophy" size={22} color="#E0A82E" />
            </Pressable>
            <Pressable style={s.iconBtn} onPress={() => router.push('/search')} hitSlop={8}>
              <Ionicons name="search" size={22} color={colors.text} />
            </Pressable>
          </View>
        </View>

        <View style={s.regionGrid}>
          {(isHost ? [] : regions.filter((r) => ['asia', 'arab', 'india'].includes(r.key))).map((r) => (
            <View key={r.key} style={s.regionCell}>
              <RegionCard region={r} onPress={() => router.push({ pathname: '/region/[key]', params: { key: r.key } })} />
            </View>
          ))}
        </View>
        {isHost ? null : <HomeBanner />}
      </LinearGradient>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabs}>
        {TABS.filter((t) => !isHost || t.key !== 'popular').map((t) => (
          <Chip key={t.key} label={t.label} icon={t.icon} active={tab === t.key} onPress={() => setTab(t.key)} />
        ))}
      </ScrollView>
    </View>
  );

  if (isHost) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <MemberGrid
          members={members.hosts}
          loading={members.loading}
          refreshing={members.refreshing}
          error={members.error}
          onRefresh={() => members.reload(true)}
          onEndReached={members.loadMore}
          header={header}
          emptyText={tab === 'online' ? 'Belum ada pengguna yang online' : 'Belum ada pengguna'}
        />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <HostGrid
        hosts={list.hosts}
        loading={list.loading}
        refreshing={list.refreshing}
        error={list.error}
        onRefresh={() => {
          loadRegions();
          list.reload(true);
        }}
        onEndReached={list.loadMore}
        header={header}
        emptyText={tab === 'live' ? 'Belum ada host yang sedang live' : tab === 'online' ? 'Belum ada host yang online' : 'Belum ada host'}
      />
    </View>
  );
}

const s = StyleSheet.create({
  hero: { paddingHorizontal: 16, paddingBottom: 8 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  title: { fontSize: 22, fontWeight: '800', color: colors.text, letterSpacing: -0.3 },
  coins: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
    height: 38,
    borderRadius: radius.pill,
  },
  coinsText: { fontWeight: '800', color: colors.text },
  iconBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  regionGrid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -5 },
  regionCell: { width: '33.333%', padding: 5 },
  tabs: { gap: 10, paddingHorizontal: 16, paddingVertical: 12 },
});
