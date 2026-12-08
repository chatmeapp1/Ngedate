import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState, useMemo } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { DarkStatus } from '@/components/DarkStatus';
import { Text } from '@/components/I18nText';
import { Avatar, Empty, Loading, ScreenHeader, Diamond } from '@/components/ui';
import { api } from '@/lib/api';
import { compact, number } from '@/lib/format';
import { radius } from '@/lib/theme';
import { usePalette, type Palette } from '@/lib/palette';

interface Item {
  id: number;
  title: string;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number;
  endedReason: string | null;
  peakViewers: number;
  viewers: number;
  gifters: number;
  giftDiamonds: number;
  newFollowers: number;
}
interface Total {
  count: number;
  seconds: number;
  giftDiamonds: number;
  peakViewers: number;
}
interface History {
  totals: { week: Total; month: Total };
  items: Item[];
}
interface Detail {
  topGifters: { user: { id: number; displayName: string; avatarUrl: string | null }; diamonds: number }[];
}

const REASON: Record<string, string> = { limit: 'Batas durasi', dropped: 'Terputus', admin: 'Dihentikan admin', timeout: 'Tidak mulai' };

const dur = (sec: number) => {
  const m = Math.floor(sec / 60);
  return m < 60 ? `${m} mnt` : `${Math.floor(m / 60)} j ${m % 60} mnt`;
};
const hours = (sec: number) => `${(sec / 3600).toFixed(1).replace('.', ',')} jam`;

const DAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const dayKey = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};
const dayLabel = (iso: string) => {
  const d = new Date(iso);
  const t = new Date();
  const y = new Date();
  y.setDate(t.getDate() - 1);
  const base = `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  if (dayKey(iso) === dayKey(t.toISOString())) return `Hari ini · ${base}`;
  if (dayKey(iso) === dayKey(y.toISOString())) return `Kemarin · ${base}`;
  return `${DAYS[d.getDay()]}, ${base}`;
};
const clock = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}.${p(d.getMinutes())}`;
};

interface Day {
  key: string;
  label: string;
  items: Item[];
  seconds: number;
  diamonds: number;
  viewers: number;
  followers: number;
  peak: number;
}
function groupByDay(items: Item[]): Day[] {
  const map = new Map<string, Day>();
  for (const it of items) {
    const k = dayKey(it.startedAt);
    let d = map.get(k);
    if (!d) {
      d = { key: k, label: dayLabel(it.startedAt), items: [], seconds: 0, diamonds: 0, viewers: 0, followers: 0, peak: 0 };
      map.set(k, d);
    }
    d.items.push(it);
    d.seconds += it.durationSeconds;
    d.diamonds += it.giftDiamonds;
    d.viewers += it.viewers;
    d.followers += it.newFollowers;
    d.peak = Math.max(d.peak, it.peakViewers);
  }
  return [...map.values()];
}

function DayCard({ day }: { day: Day }) {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const [open, setOpen] = useState(false);
  return (
    <View style={s.card}>
      <Pressable onPress={() => setOpen((o) => !o)} style={{ gap: 8 }}>
        <View style={s.cardHead}>
          <View style={{ flex: 1 }}>
            <Text style={s.cardTitle}>{day.label}</Text>
            <Text style={s.cardDate}>{day.items.length} siaran</Text>
          </View>
          <View style={s.durChip}>
            <Ionicons name="time-outline" size={12} color="#6D28D9" />
            <Text style={s.durText}>{dur(day.seconds)}</Text>
          </View>
          <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textDim} />
        </View>
        <View style={s.statsRow}>
          <Stat icon="eye-outline" value={number(day.viewers)} label="penonton" />
          <Stat icon="trending-up-outline" value={number(day.peak)} label="puncak" />
          <Stat icon="diamond-outline" value={compact(day.diamonds)} label="diamond" />
          <Stat icon="person-add-outline" value={number(day.followers)} label="pengikut" />
        </View>
      </Pressable>
      {open ? (
        <View style={s.detail}>
          {day.items.map((it) => (
            <Row key={it.id} item={it} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function Stat({ icon, value, label }: { icon: keyof typeof Ionicons.glyphMap; value: string; label: string }) {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={s.stat}>
      <Ionicons name={icon} size={14} color={colors.primary} />
      <Text style={s.statValue}>{value}</Text>
      <Text style={s.statLabel}>{label}</Text>
    </View>
  );
}

function Row({ item }: { item: Item }) {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const toggle = () => {
    setOpen((o) => !o);
    if (!detail) api.get<Detail>(`/api/live/history/${item.id}`).then(setDetail).catch(() => setDetail({ topGifters: [] }));
  };
  return (
    <Pressable onPress={toggle} style={s.sub}>
      <View style={s.cardHead}>
        <View style={{ flex: 1 }}>
          <Text style={s.cardTitle} numberOfLines={1}>
            {item.title || 'Tanpa judul'}
          </Text>
          <Text style={s.cardDate}>{clock(item.startedAt)}</Text>
        </View>
        <View style={s.durChip}>
          <Ionicons name="time-outline" size={12} color="#6D28D9" />
          <Text style={s.durText}>{dur(item.durationSeconds)}</Text>
        </View>
      </View>
      <View style={s.statsRow}>
        <Stat icon="eye-outline" value={number(item.viewers)} label="penonton" />
        <Stat icon="trending-up-outline" value={number(item.peakViewers)} label="puncak" />
        <Stat icon="diamond-outline" value={compact(item.giftDiamonds)} label="diamond" />
        <Stat icon="person-add-outline" value={number(item.newFollowers)} label="pengikut" />
      </View>
      {item.endedReason && REASON[item.endedReason] ? <Text style={s.reason}>{REASON[item.endedReason]}</Text> : null}
      {open ? (
        <View style={s.detail}>
          <Text style={s.detailTitle}>Pengirim gift terbesar ({number(item.gifters)} orang)</Text>
          {!detail ? (
            <ActivityIndicator color={colors.primary} style={{ marginVertical: 10 }} />
          ) : !detail.topGifters.length ? (
            <Text style={s.none}>Belum ada gift di siaran ini</Text>
          ) : (
            detail.topGifters.map((g, i) => (
              <View key={g.user.id} style={s.gifter}>
                <Text style={s.rank}>{i + 1}</Text>
                <Avatar uri={g.user.avatarUrl} name={g.user.displayName} size={28} />
                <Text style={s.gifterName} numberOfLines={1}>
                  {g.user.displayName}
                </Text>
                <Text style={s.gifterVal}>{number(g.diamonds)} <Diamond size={13} /></Text>
              </View>
            ))
          )}
        </View>
      ) : null}
    </Pressable>
  );
}

function TotalCol({ label, t }: { label: string; t: Total }) {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={{ flex: 1 }}>
      <Text style={s.totLabel}>{label}</Text>
      <Text style={s.totMain}>{t.count} siaran</Text>
      <Text style={s.totSub}>{hours(t.seconds)} · {compact(t.giftDiamonds)} <Diamond size={13} /></Text>
    </View>
  );
}

/** Riwayat siaran host: total 7 dan 30 hari, lalu daftar siaran terbaru (ketuk untuk melihat pengirim gift terbesar). */
export default function LiveHistory() {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const [data, setData] = useState<History | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await api.get<History>('/api/live/history'));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <DarkStatus />
      <ScreenHeader dark={colors.dark} title="Riwayat siaran" />
      {!data ? (
        failed ? <Empty dark={colors.dark} icon="cloud-offline-outline" title="Riwayat tidak bisa dimuat" subtitle="Periksa koneksi lalu coba lagi" /> : <Loading />
      ) : (
        <FlatList
          data={groupByDay(data.items)}
          keyExtractor={(d) => d.key}
          contentContainerStyle={{ padding: 16, gap: 8 }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              colors={[colors.primary]}
              onRefresh={async () => {
                setRefreshing(true);
                await load();
                setRefreshing(false);
              }}
            />
          }
          ListHeaderComponent={
            <LinearGradient colors={['#4C1D95', '#7C3AED', '#C084FC']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.totals}>
              <TotalCol label="7 hari terakhir" t={data.totals.week} />
              <View style={s.sep} />
              <TotalCol label="30 hari terakhir" t={data.totals.month} />
            </LinearGradient>
          }
          ListEmptyComponent={<Empty dark={colors.dark} icon="videocam-outline" title="Belum ada siaran" subtitle="Siaran yang sudah selesai akan muncul di sini" />}
          renderItem={({ item }) => <DayCard day={item} />}
        />
      )}
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  totals: { flexDirection: 'row', borderRadius: 18, padding: 14, marginBottom: 6 },
  sep: { width: 1, backgroundColor: 'rgba(255,255,255,0.25)', marginHorizontal: 12 },
  totLabel: { color: 'rgba(255,255,255,0.8)', fontSize: 11 },
  totMain: { color: '#fff', fontSize: 18, fontWeight: '500', marginTop: 2 },
  totSub: { color: 'rgba(255,255,255,0.9)', fontSize: 11.5, marginTop: 2 },
  sub: { backgroundColor: colors.bg, borderRadius: radius.md, padding: 10, gap: 8 },
  card: { backgroundColor: colors.surface, borderRadius: radius.md, padding: 12, gap: 8 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { fontSize: 14, fontWeight: '500', color: colors.text },
  cardDate: { fontSize: 11, color: colors.textDim, marginTop: 1 },
  durChip: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: colors.chipBg, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3 },
  durText: { fontSize: 11, color: '#C4B5FD', fontWeight: '500' },
  statsRow: { flexDirection: 'row', justifyContent: 'space-between' },
  stat: { alignItems: 'center', flex: 1, gap: 1 },
  statValue: { fontSize: 13, fontWeight: '500', color: colors.text },
  statLabel: { fontSize: 10, color: colors.textDim },
  reason: { fontSize: 11, color: colors.danger },
  detail: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: 8, gap: 6 },
  detailTitle: { fontSize: 12, color: colors.textSub, fontWeight: '500' },
  none: { fontSize: 12, color: colors.textDim },
  gifter: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rank: { width: 16, fontSize: 12, color: colors.textDim, textAlign: 'center' },
  gifterName: { flex: 1, fontSize: 13, color: colors.text },
  gifterVal: { fontSize: 12.5, color: colors.text, fontWeight: '500' },
});
