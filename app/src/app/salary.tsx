import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState, useMemo } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { DarkStatus } from '@/components/DarkStatus';
import { Text } from '@/components/I18nText';
import { Empty, Loading, ScreenHeader } from '@/components/ui';
import { useAuth } from '@/context/auth';
import { api } from '@/lib/api';
import { number } from '@/lib/format';
import { usePalette, type Palette } from '@/lib/palette';
import type { SalaryStatus } from '@/lib/types';

const pad = (n: number) => String(n).padStart(2, '0');
function remain(sec: number) {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return d > 0 ? `${d} hari ${pad(h)}:${pad(m)}` : `${pad(h)}:${pad(m)}:${pad(sec % 60)}`;
}

function Bar({ label, value, max, done, suffix = '' }: { label: string; value: number; max: number; done: boolean; suffix?: string }) {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const pct = max > 0 ? Math.min(1, value / max) : 1;
  return (
    <View style={{ gap: 6 }}>
      <View style={s.barHead}>
        <Text style={s.barLabel}>{label}</Text>
        <Text style={[s.barValue, done && { color: '#4ADE9F' }]}>
          {number(value)}/{number(max)}
          {suffix}
        </Text>
      </View>
      <View style={s.track}>
        <View style={[s.fill, { width: `${pct * 100}%`, backgroundColor: done ? '#22C55E' : colors.primary }]} />
      </View>
    </View>
  );
}

/** Gaji pokok host: syarat online, hari valid, dan target pendapatan. Dibayar otomatis bila semuanya terpenuhi. */
export default function Salary() {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const { refreshMe } = useAuth();
  const [st, setSt] = useState<SalaryStatus | null>(null);
  const [left, setLeft] = useState(0); // sisa detik periode mingguan
  const [leftDay, setLeftDay] = useState(0); // sisa detik sampai pergantian hari 00:00 WIB
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api.get<SalaryStatus>('/api/salary');
      setSt(r);
      setLeft(r.weekEndsIn ?? 0);
      setLeftDay(r.dayEndsIn ?? 0);
      if (r.paid) refreshMe(); // saldo diamond bertambah
    } catch {
      setSt((x) => x ?? { enrolled: false });
    }
  }, [refreshMe]);

  useFocusEffect(
    useCallback(() => {
      load();
      // Selama layar terbuka, segarkan tiap menit supaya menit online & pendapatan ikut bergerak
      const t = setInterval(load, 60_000);
      return () => clearInterval(t);
    }, [load])
  );
  useEffect(() => {
    const t = setInterval(() => {
      setLeft((l) => Math.max(0, l - 1));
      setLeftDay((d) => (d <= 1 ? (load(), 0) : d - 1)); // pergantian hari: muat ulang (menit online harian kembali 0)
    }, 1000);
    return () => clearInterval(t);
  }, []);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <DarkStatus />
      <ScreenHeader dark={colors.dark} title="Gaji pokok" />
      {st === null ? (
        <Loading />
      ) : !st.enrolled ? (
        <Empty dark={colors.dark} icon="wallet-outline" title="Belum ikut program gaji pokok" subtitle="Hubungi admin atau agency untuk bergabung" />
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
          <View style={s.card}>
            {st.level ? (
              <View style={{ gap: 4 }}>
                <Text style={s.levelBadge}>Level {st.level}</Text>
                <Text style={s.note}>
                  Capai target minggu ini{st.upLevel ? ` untuk naik ke level ${st.upLevel} minggu depan` : ' untuk bertahan di level tertinggi'}.
                  {st.downLevel ? ` Jika target tidak tercapai, kamu turun ke level ${st.downLevel}.` : ''} Level diperbarui tiap Senin 00:00 WIB.
                </Text>
              </View>
            ) : null}
            <Text style={s.title}>
              Gaji pokok: {st.basis === 'live' ? 'siaran live' : 'online di app'} selama {number(st.minutesPerDay ?? 0)} menit setiap hari selama {st.daysRequired} hari dalam seminggu, dan capai target
              pendapatan dari pesan maupun gift untuk mendapatkan {number(st.reward ?? 0)} diamond.
            </Text>
            <Text style={s.note}>
              📌 Hari dihitung valid jika {st.basis === 'live' ? 'siaran live' : 'online di app'} minimal {number(st.minutesPerDay ?? 0)} menit. Gaji dibayar otomatis begitu semua syarat terpenuhi.
            </Text>

            <View style={s.bars}>
              <Bar label={st.basis === 'live' ? 'Live hari ini' : 'Online hari ini'} value={Math.min(st.todayMinutes ?? 0, st.minutesPerDay ?? 0)} max={st.minutesPerDay ?? 0} done={(st.todayMinutes ?? 0) >= (st.minutesPerDay ?? 1)} suffix=" menit" />
              <Bar label="Hari valid minggu ini" value={st.validDays ?? 0} max={st.daysRequired ?? 0} done={(st.validDays ?? 0) >= (st.daysRequired ?? 1)} suffix=" hari" />
              <Bar label="Target pendapatan (chat + gift)" value={Math.min(st.income ?? 0, st.incomeTarget ?? 0)} max={st.incomeTarget ?? 0} done={(st.income ?? 0) >= (st.incomeTarget ?? 1)} />
            </View>

            <View style={s.rewardRow}>
              <Ionicons name="diamond" size={20} color="#38BDF8" />
              <Text style={s.rewardText}>+{number(st.reward ?? 0)}</Text>
              <View style={{ flex: 1 }} />
              <View style={[s.chip, st.paid ? { backgroundColor: 'rgba(34,197,94,0.2)' } : st.met ? { backgroundColor: 'rgba(14,165,233,0.2)' } : null]}>
                <Text style={[s.chipText, st.paid ? { color: '#86EFAC' } : null]}>{st.paid ? 'Sudah dibayar' : st.met ? 'Segera dibayar' : 'Berjalan'}</Text>
              </View>
            </View>
          </View>

          <View style={s.timer}>
            <Ionicons name="time" size={16} color="#F43F5E" />
            <Text style={s.timerText}>Reset harian pukul 00:00 WIB · sisa {remain(leftDay)}</Text>
          </View>
          <Text style={s.weekNote}>Periode mingguan berakhir Senin 00:00 WIB (sisa {remain(left)}).</Text>
          <Text style={s.hint}>{st.basis === 'live' ? 'Waktu dihitung saat kamu sedang siaran live (siaran terputus tidak dihitung).' : 'Waktu online dihitung saat app terbuka di layar.'} Pesan gratis dan hadiah tugas tidak dihitung sebagai pendapatan.</Text>
        </ScrollView>
      )}
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 20, padding: 18, gap: 14 },
  title: { fontSize: 16, fontWeight: '600', color: colors.text, lineHeight: 24 },
  note: { fontSize: 13.5, color: colors.textSub, lineHeight: 20 },
  bars: { gap: 14, marginTop: 4 },
  barHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  barLabel: { flex: 1, fontSize: 13.5, color: colors.text, fontWeight: '500' },
  barValue: { fontSize: 13.5, color: colors.textSub, fontWeight: '600' },
  track: { height: 8, borderRadius: 4, backgroundColor: colors.chipBg, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  rewardRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 },
  levelBadge: { color: '#E879F9', fontSize: 22, fontWeight: '800' },
  rewardText: { fontSize: 20, fontWeight: '700', color: '#E879F9' },
  chip: { paddingHorizontal: 12, height: 28, borderRadius: 14, backgroundColor: colors.chipBg, alignItems: 'center', justifyContent: 'center' },
  chipText: { fontSize: 12.5, fontWeight: '600', color: colors.primary },
  timer: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(244,63,94,0.18)', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10 },
  timerText: { flex: 1, color: '#F43F5E', fontSize: 12.5, fontWeight: '600' },
  weekNote: { fontSize: 12.5, color: colors.textSub, marginTop: -6, paddingHorizontal: 4 },
  hint: { fontSize: 12, color: colors.textDim, lineHeight: 18 },
});
