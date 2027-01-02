import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PanResponder, Pressable, ScrollView, StyleSheet, View } from 'react-native';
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
import { colors, darkHome, radius } from '@/lib/theme';
import type { HostTab, RegionCount, RegionKey, Member } from '@/lib/types';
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
  // Beranda berlatar ungu gelap untuk pengguna dan host
  const dark = true;
  const [focused, setFocused] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, [])
  );
  // Akun host: tab Live menampilkan host lain yang sedang live (bisa ditonton); tab lain menampilkan pengguna
  const hostLive = isHost && tab === 'live';
  const list = useHosts({ tab, enabled: !isHost || hostLive });
  const members = useHosts<Member>({ tab: tab === 'popular' || tab === 'live' ? 'all' : tab, path: '/api/members', enabled: isHost && !hostLive });

  // Tab Live: segarkan diam-diam tiap 8 detik supaya kartu muncul saat host mulai live dan hilang saat berakhir
  const reloadList = list.reload;
  useEffect(() => {
    if (tab !== 'live') return;
    const t = setInterval(() => reloadList(false, true), 8000);
    return () => clearInterval(t);
  }, [tab, reloadList]);

  // Tab yang terlihat: host tidak punya tab Populer
  const visibleTabs = TABS.filter((t) => !isHost || t.key !== 'popular');

  // Geser kiri/kanan di area daftar host untuk pindah tab (kiri = tab berikutnya). Hanya di bawah header supaya
  // banner dan baris tab tetap bisa digeser sendiri.
  const headerH = useRef(0);
  const listHeaderH = useRef(0);
  const scrollY = useRef(0);
  const swipeTab = useRef((_dir: 1 | -1) => {});
  swipeTab.current = (dir) => {
    const i = visibleTabs.findIndex((t) => t.key === tab);
    const next = visibleTabs[i + dir];
    if (next) setTab(next.key);
  };
  const swipe = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponderCapture: (e, g) => {
        // y awal sentuhan (di web y0 bisa 0, jadi turunkan dari posisi sekarang)
        const y0 = g.y0 || (e.nativeEvent.pageY ?? 0) - g.dy;
        return Math.abs(g.dx) > 24 && Math.abs(g.dx) > Math.abs(g.dy) * 2.2 && y0 > headerH.current + Math.max(0, listHeaderH.current - scrollY.current) + 4;
      },
      onPanResponderRelease: (_e, g) => {
        if (g.dx < -60) swipeTab.current(1);
        else if (g.dx > 60) swipeTab.current(-1);
      },
    })
  ).current;
  const chipsRef = useRef<ScrollView>(null);
  useEffect(() => {
    const i = visibleTabs.findIndex((t) => t.key === tab);
    chipsRef.current?.scrollTo({ x: Math.max(0, i * 92 - 48), animated: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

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

  // Baris logo & ikon: selalu diam di atas
  const fixedTop = (
    <View onLayout={(e) => (headerH.current = e.nativeEvent.layout.height)} style={[s.hero, { paddingTop: insets.top + 10, paddingBottom: isHost ? 8 : 0 }]}>
        <View style={s.titleRow}>
          <View>
            <Image source={require('../../../assets/home/logo.webp')} style={s.logo} contentFit="contain" />
            {isHost ? <Text style={s.sub}>Sapa pengguna yang sedang online</Text> : null}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {isHost ? null : (
              <Pressable style={s.coins} onPress={() => router.push('/wallet')}>
                <Image source={require('../../../assets/home/coin.webp')} style={{ width: 22, height: 22 }} contentFit="contain" />
                <Text style={s.coinsText}>{compact(user?.coins ?? 0)}</Text>
                <View style={s.plus}>
                  <Ionicons name="add" size={14} color="#4A2A00" />
                </View>
              </Pressable>
            )}
            <Pressable onPress={() => router.push('/rankings')} hitSlop={8}>
              <Image source={require('../../../assets/home/trophy.webp')} style={s.iconImg} contentFit="contain" />
            </Pressable>
            <Pressable onPress={() => router.push('/search')} hitSlop={8}>
              <Image source={require('../../../assets/home/search.webp')} style={s.iconImg} contentFit="contain" />
            </Pressable>
          </View>
        </View>
    </View>
  );
  const header = (
    <View onLayout={(e) => (listHeaderH.current = e.nativeEvent.layout.height)}>
      <View style={[s.hero, { paddingTop: 0 }]}>
        <View style={s.regionGrid}>
          {(isHost ? [] : regions.filter((r) => ['asia', 'arab', 'india'].includes(r.key))).map((r) => (
            <View key={r.key} style={s.regionCell}>
              <RegionCard region={r} onPress={() => router.push({ pathname: '/region/[key]', params: { key: r.key } })} />
            </View>
          ))}
        </View>
        {isHost ? null : <HomeBanner heightRatio={0.26} />}
      </View>

      <ScrollView ref={chipsRef} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabs}>
        {visibleTabs.map((t) => (
          <Chip key={t.key} dark={dark} label={t.label} icon={t.icon} active={tab === t.key} onPress={() => setTab(t.key)} />
        ))}
      </ScrollView>
    </View>
  );

  if (isHost) {
    return (
      <View style={{ flex: 1, backgroundColor: darkHome.bg }} {...swipe.panHandlers}>
        <Image source={require('../../../assets/home/bg.webp')} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="top" pointerEvents="none" />
        {focused ? <StatusBar style="light" /> : null}
        {/* Beranda host: bagian atas tetap diam; hanya daftar yang bergulir */}
        {fixedTop}
        {header}
        {hostLive ? (
          <HostGrid
            dark
            hosts={list.hosts.filter((h) => h.id !== user?.id)}
            loading={list.loading}
            refreshing={list.refreshing}
            error={list.error}
            onRefresh={() => list.reload(true)}
            onEndReached={list.loadMore}
            liveMode
            emptyText="Belum ada host lain yang sedang live"
          />
        ) : (
        <MemberGrid
          dark
          members={members.hosts}
          loading={members.loading}
          refreshing={members.refreshing}
          error={members.error}
          onRefresh={() => members.reload(true)}
          onEndReached={members.loadMore}
          emptyText={tab === 'online' ? 'Belum ada pengguna yang online' : 'Belum ada pengguna'}
        />
        )}
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: darkHome.bg }} {...swipe.panHandlers}>
      <Image source={require('../../../assets/home/bg.webp')} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="top" pointerEvents="none" />
      {focused ? <StatusBar style="light" /> : null}
      {/* Beranda pengguna: baris logo & ikon diam; wilayah, banner dan tab ikut bergulir supaya kartu host lebih banyak terlihat */}
      {fixedTop}
      <HostGrid
        dark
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
        liveMode={tab === 'live'}
        onScroll={(y) => (scrollY.current = y)}
        emptyText={tab === 'live' ? 'Belum ada host yang sedang live' : tab === 'online' ? 'Belum ada host yang online' : 'Belum ada host'}
      />
    </View>
  );
}

const s = StyleSheet.create({
  hero: { paddingHorizontal: 16, paddingBottom: 8 },
  logo: { width: 110, height: 47 },
  iconImg: { width: 34, height: 38 },
  plus: { width: 20, height: 20, borderRadius: 10, backgroundColor: '#F5C453', alignItems: 'center', justifyContent: 'center' },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  sub: { color: 'rgba(255,255,255,0.78)', fontSize: 12, fontWeight: '500', marginTop: 1 },
  title: { fontSize: 22, fontWeight: '800', color: colors.text, letterSpacing: -0.3 },
  coins: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(40,12,80,0.7)',
    borderWidth: 1.5,
    borderColor: 'rgba(245,196,83,0.8)',
    paddingLeft: 8,
    paddingRight: 6,
    height: 38,
    borderRadius: radius.pill,
  },
  coinsText: { fontWeight: '800', color: '#fff' },
  iconBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  regionGrid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -5 },
  regionCell: { width: '33.333%', padding: 5 },
  tabs: { gap: 10, paddingHorizontal: 16, paddingVertical: 12 },
});
