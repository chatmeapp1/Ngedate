import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState, useMemo } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { DarkStatus } from '@/components/DarkStatus';
import { Text } from '@/components/I18nText';
import { Coin, Loading, ScreenHeader } from '@/components/ui';
import { useAuth } from '@/context/auth';
import { api, errorMessage } from '@/lib/api';
import { number } from '@/lib/format';
import { usePalette, type Palette } from '@/lib/palette';
import type { HostTask } from '@/lib/types';

const ICON: Record<string, React.ComponentProps<typeof Ionicons>['name']> = {
  moment: 'images',
  photos: 'camera',
  checkin: 'calendar',
  like: 'heart',
};

const pad = (n: number) => String(n).padStart(2, '0');
const dayClock = (sec: number) => {
  const d = Math.floor(sec / 86400);
  return `${d} hari ${clock(sec % 86400)}`;
};
const clock = (sec: number) => `${pad(Math.floor(sec / 3600))}:${pad(Math.floor((sec % 3600) / 60))}:${pad(sec % 60)}`;

/** Tugas host: pemula (sekali) dan harian (reset 00:00 WIB). Hadiah berupa diamond. */
export default function Tasks() {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const { refreshMe } = useAuth();
  const [data, setData] = useState<{ tasks: HostTask[]; resetIn: number; weeklyResetIn?: number } | null>(null);
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api.get<{ tasks: HostTask[]; resetIn: number; weeklyResetIn?: number }>('/api/tasks');
      setData(r);
      setLeft(r.resetIn);
    } catch (e) {
      setData((d) => d ?? { tasks: [], resetIn: 0 });
      Alert.alert('Gagal memuat', errorMessage(e));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // Hitung mundur reset harian; saat habis, muat ulang
  useEffect(() => {
    if (!data) return;
    const t = setInterval(() => setLeft((l) => (l <= 1 ? (load(), 0) : l - 1)), 1000);
    return () => clearInterval(t);
  }, [data, load]);

  const claim = async (t: HostTask) => {
    setBusy(t.key);
    try {
      const r = await api.post<{ reward: number; currency?: string; tasks: HostTask[]; resetIn: number; weeklyResetIn?: number }>(`/api/tasks/${t.key}/claim`);
      setData({ tasks: r.tasks, resetIn: r.resetIn, weeklyResetIn: r.weeklyResetIn });
      refreshMe();
      Alert.alert('Hadiah diterima', `+${number(r.reward)} ${r.currency === 'coin' ? 'koin' : 'diamond'} masuk ke saldo kamu.`);
    } catch (e) {
      Alert.alert('Gagal', errorMessage(e));
      load();
    } finally {
      setBusy(null);
    }
  };

  const start = (t: HostTask) => {
    if (t.go === 'moment') router.push('/moment/new');
    else if (t.go === 'photos') router.push('/edit-profile');
    else router.push('/'); // sukai: cari pengguna di Beranda
  };

  const card = (t: HostTask) => {
    const claimable = t.state === 'claimable';
    const done = t.state === 'done';
    return (
      <View key={t.key} style={s.card}>
        <View style={s.cardTop}>
          <View style={s.icon}>
            <Ionicons name={ICON[t.key] ?? 'star'} size={18} color={colors.primary} />
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={s.title}>{t.title}</Text>
            <View style={s.reward}>
              {t.currency === 'coin' ? <Coin size={12} /> : <Ionicons name="diamond" size={12} color="#38BDF8" />}
              <Text style={s.rewardText}>+{number(t.reward)}{t.currency === 'coin' ? ' koin' : ''}</Text>
            </View>
            {t.custom ? (
              <View style={{ gap: 3 }}>
                <View style={s.bar}>
                  <View style={[s.barFill, { width: `${Math.min(100, (t.progress / t.target) * 100)}%` }]} />
                </View>
                <Text style={s.barText}>{number(t.progress)}/{number(t.target)}{t.unit ? ` ${t.unit}` : ''}</Text>
              </View>
            ) : null}
          </View>
        </View>
        <Pressable
          disabled={done || busy === t.key}
          onPress={() => (claimable ? claim(t) : start(t))}
          style={[s.btn, claimable && { backgroundColor: '#22C55E' }, done && { backgroundColor: '#D1D5DB' }]}
        >
          {busy === t.key ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.btnText}>{done ? 'Selesai' : claimable ? 'Klaim' : 'Mulai'}</Text>}
        </Pressable>
      </View>
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <DarkStatus />
      <ScreenHeader dark={colors.dark} title="Tugas harian" />
      {data === null ? (
        <Loading />
      ) : (
        <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 40, gap: 8 }}>
          <Text style={s.section}>Tugas pemula</Text>
          {data.tasks.filter((t) => t.group === 'beginner').map(card)}

          <View style={s.dailyHead}>
            <Text style={s.section}>Tugas harian</Text>
            <View style={s.timer}>
              <Ionicons name="time" size={12} color="#F43F5E" />
              <Text style={s.timerText}>Tugas akan direset dalam {clock(left)}.</Text>
            </View>
          </View>
          {data.tasks.filter((t) => t.group === 'daily').map(card)}

          {data.tasks.some((t) => t.group === 'weekly') ? (
            <>
              <View style={s.dailyHead}>
                <Text style={s.section}>Tugas mingguan</Text>
                <View style={s.timer}>
                  <Ionicons name="time" size={12} color="#F43F5E" />
                  <Text style={s.timerText}>Direset dalam {dayClock(Math.max(0, (data.weeklyResetIn ?? 0) - (data.resetIn - left)))}.</Text>
                </View>
              </View>
              {data.tasks.filter((t) => t.group === 'weekly').map(card)}
            </>
          ) : null}
        </ScrollView>
      )}
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  section: { fontSize: 15, fontWeight: '500', color: colors.text, marginTop: 4 },
  dailyHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6, flexWrap: 'wrap' },
  timer: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(244,63,94,0.18)', paddingHorizontal: 8, height: 22, borderRadius: 6 },
  timerText: { color: '#F43F5E', fontSize: 10.5, fontWeight: '400' },
  card: { backgroundColor: colors.surface, borderRadius: 14, overflow: 'hidden' },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, paddingBottom: 8 },
  icon: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.chipBg, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 12.5, fontWeight: '400', color: colors.text, lineHeight: 17 },
  reward: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  rewardText: { color: '#A78BFA', fontSize: 12, fontWeight: '500' },
  bar: { height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.12)', overflow: 'hidden' },
  barFill: { height: 6, borderRadius: 3, backgroundColor: '#A78BFA' },
  barText: { color: colors.textDim, fontSize: 10.5 },
  btn: { height: 30, backgroundColor: '#FF7A1A', alignItems: 'center', justifyContent: 'center' },
  btnText: { color: '#fff', fontSize: 12, fontWeight: '500' },
});
