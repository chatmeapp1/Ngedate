import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState, useMemo } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { DarkStatus } from '@/components/DarkStatus';
import { Text } from '@/components/I18nText';
import { Loading, ScreenHeader } from '@/components/ui';
import { api } from '@/lib/api';
import { number } from '@/lib/format';
import { usePalette, type Palette } from '@/lib/palette';
import type { Earnings, EarningsPeriod } from '@/lib/types';

type Period = keyof EarningsPeriod;
const PERIODS: { key: Period; label: string; title: string }[] = [
  { key: 'today', label: 'Hari ini', title: 'Pendapatan hari ini' },
  { key: 'week', label: 'Minggu ini', title: 'Pendapatan minggu ini' },
  { key: 'month', label: 'Bulan ini', title: 'Pendapatan bulan ini' },
  { key: 'total', label: 'Total', title: 'Total pendapatan' },
];
const GROUPS: { key: keyof Earnings['groups']; label: string; icon: keyof typeof Ionicons.glyphMap; color: string }[] = [
  { key: 'gift', label: 'Hadiah (gift)', icon: 'gift', color: '#EC4899' },
  { key: 'chat', label: 'Pesan chat', icon: 'chatbubble', color: '#8B5CF6' },
  { key: 'media', label: 'Foto & video privat', icon: 'images', color: '#0EA5E9' },
  { key: 'bonus', label: 'Gaji pokok & tugas', icon: 'ribbon', color: '#F59E0B' },
];
const DAY_NAMES = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

function duration(sec: number) {
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m} mnt`;
  return `${Math.floor(m / 60)} jam ${m % 60} mnt`;
}

/** Pendapatan host: saldo, total per periode, rincian sumber, dan grafik 7 hari bersama durasi live. */
export default function EarningsScreen() {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const [data, setData] = useState<Earnings | null>(null);
  const [period, setPeriod] = useState<Period>('today');
  const [refreshing, setRefreshing] = useState(false);
  const [salaryOn, setSalaryOn] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await api.get<Earnings>('/api/earnings'));
    } catch {
      /* biarkan data lama */
    }
    api
      .get<{ enrolled: boolean }>('/api/salary')
      .then((r) => setSalaryOn(!!r.enrolled))
      .catch(() => {});
  }, []);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const max = data ? Math.max(1, ...data.daily.map((d) => d.diamonds)) : 1;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <DarkStatus />
      <ScreenHeader dark={colors.dark} title="Pendapatan" />
      {!data ? (
        <Loading />
      ) : (
        <ScrollView
          contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 14 }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={async () => {
                setRefreshing(true);
                await load();
                setRefreshing(false);
              }}
              colors={[colors.primary]}
            />
          }
        >
          <View style={s.balance}>
            <View style={{ flex: 1 }}>
              <Text style={s.balLabel}>Saldo diamond</Text>
              <View style={s.balRow}>
                <Ionicons name="diamond" size={22} color="#38BDF8" />
                <Text style={s.balValue}>{number(data.balance)}</Text>
              </View>
            </View>
            <Pressable onPress={() => router.push('/withdraw')} style={s.withdrawBtn}>
              <Text style={s.withdrawText}>Tarik</Text>
            </Pressable>
          </View>

          <View style={s.tabs}>
            {PERIODS.map((p) => (
              <Pressable key={p.key} onPress={() => setPeriod(p.key)} style={[s.tab, period === p.key && s.tabOn]}>
                <Text style={[s.tabText, period === p.key && s.tabTextOn]}>{p.label}</Text>
              </Pressable>
            ))}
          </View>

          <View style={s.card}>
            <Text style={s.cardLabel}>{PERIODS.find((p) => p.key === period)!.title}</Text>
            <View style={s.balRow}>
              <Ionicons name="diamond" size={20} color="#38BDF8" />
              <Text style={s.big}>{number(data[period])}</Text>
            </View>
            <View style={{ gap: 12, marginTop: 6 }}>
              {GROUPS.map((g) => (
                <View key={g.key} style={s.srcRow}>
                  <View style={[s.srcIcon, { backgroundColor: g.color }]}>
                    <Ionicons name={g.icon} size={14} color="#fff" />
                  </View>
                  <Text style={s.srcLabel}>{g.label}</Text>
                  <Text style={s.srcValue}>{number(data.groups[g.key][period])}</Text>
                </View>
              ))}
            </View>
          </View>

          <View style={s.card}>
            <Text style={s.cardLabel}>7 hari terakhir</Text>
            <View style={s.chart}>
              {data.daily.map((d, i) => {
                const dt = new Date(`${d.day}T00:00:00`);
                const last = i === data.daily.length - 1;
                return (
                  <View key={d.day} style={s.col}>
                    <Text style={s.colVal}>{d.diamonds ? number(d.diamonds) : ''}</Text>
                    <View style={s.colTrack}>
                      <View style={[s.colFill, { height: `${Math.max(d.diamonds ? 6 : 0, (d.diamonds / max) * 100)}%`, backgroundColor: last ? colors.primary : '#C4B5FD' }]} />
                    </View>
                    <Text style={[s.colDay, last && { color: colors.primary, fontWeight: '600' }]}>{DAY_NAMES[dt.getDay()]}</Text>
                    <Text style={s.colLive}>{d.liveSeconds ? duration(d.liveSeconds) : '-'}</Text>
                  </View>
                );
              })}
            </View>
            <Text style={s.legend}>Batang: diamond per hari · angka bawah: durasi live</Text>
          </View>

          <View style={s.liveRow}>
            <View style={s.liveBox}>
              <Ionicons name="videocam" size={18} color="#EF4444" />
              <Text style={s.liveVal}>{duration(data.liveSecondsToday)}</Text>
              <Text style={s.liveLabel}>Live hari ini</Text>
            </View>
            <View style={s.liveBox}>
              <Ionicons name="time" size={18} color={colors.primary} />
              <Text style={s.liveVal}>{duration(data.liveSecondsWeek)}</Text>
              <Text style={s.liveLabel}>Live 7 hari</Text>
            </View>
          </View>

          {salaryOn ? (
            <Pressable onPress={() => router.push('/salary')} style={s.link}>
              <Ionicons name="wallet-outline" size={20} color={colors.primary} />
              <Text style={s.linkText}>Lihat progres gaji pokok</Text>
              <Ionicons name="chevron-forward" size={18} color={colors.textSub} />
            </Pressable>
          ) : null}
        </ScrollView>
      )}
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  balance: { backgroundColor: colors.surface, borderRadius: 20, padding: 18, flexDirection: 'row', alignItems: 'center' },
  balLabel: { fontSize: 12.5, color: colors.textSub, fontWeight: '400' },
  balRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  balValue: { fontSize: 24, fontWeight: '600', color: colors.text },
  withdrawBtn: { paddingHorizontal: 22, height: 38, borderRadius: 19, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  withdrawText: { color: '#fff', fontWeight: '600', fontSize: 13 },
  tabs: { flexDirection: 'row', backgroundColor: colors.chipBg, borderRadius: 14, padding: 3 },
  tab: { flex: 1, height: 34, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  tabOn: { backgroundColor: colors.tabOnBg },
  tabText: { fontSize: 12, color: colors.textSub, fontWeight: '400' },
  tabTextOn: { color: colors.primary, fontWeight: '600' },
  card: { backgroundColor: colors.surface, borderRadius: 20, padding: 18, gap: 8 },
  cardLabel: { fontSize: 12.5, color: colors.textSub, fontWeight: '400' },
  big: { fontSize: 28, fontWeight: '600', color: '#E879F9' },
  srcRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  srcIcon: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  srcLabel: { flex: 1, fontSize: 13.5, color: colors.text, fontWeight: '400' },
  srcValue: { fontSize: 14, color: colors.text, fontWeight: '600' },
  chart: { flexDirection: 'row', gap: 6, marginTop: 8 },
  col: { flex: 1, alignItems: 'center', gap: 4 },
  colVal: { fontSize: 9, color: colors.textSub, height: 12, fontWeight: '400' },
  colTrack: { width: '100%', height: 110, justifyContent: 'flex-end', backgroundColor: colors.chipBg, borderRadius: 8, overflow: 'hidden' },
  colFill: { width: '100%', borderRadius: 8 },
  colDay: { fontSize: 11, color: colors.text, fontWeight: '400' },
  colLive: { fontSize: 8.5, color: colors.textSub, fontWeight: '400', textAlign: 'center' },
  legend: { fontSize: 11, color: colors.textSub, fontWeight: '400', marginTop: 2 },
  liveRow: { flexDirection: 'row', gap: 12 },
  liveBox: { flex: 1, backgroundColor: colors.surface, borderRadius: 18, padding: 14, gap: 4, alignItems: 'flex-start' },
  liveVal: { fontSize: 16, fontWeight: '600', color: colors.text },
  liveLabel: { fontSize: 12, color: colors.textSub, fontWeight: '400' },
  link: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.surface, borderRadius: 16, padding: 16 },
  linkText: { flex: 1, fontSize: 14, color: colors.text, fontWeight: '400' },
});
