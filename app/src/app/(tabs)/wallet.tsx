import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { DarkStatus } from '@/components/DarkStatus';
import { Text } from '@/components/I18nText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Coin, Empty, Diamond } from '@/components/ui';
import { useAuth } from '@/context/auth';
import { api } from '@/lib/api';
import { number } from '@/lib/format';
import { gradients, radius } from '@/lib/theme';
import { usePalette, type Palette } from '@/lib/palette';
import type { LedgerEntry, Wallet } from '@/lib/types';

const REASONS: Record<string, string> = {
  chat_hold: 'Kirim pesan',
  chat_refund: 'Pengembalian: pesan tidak dibalas',
  chat_income: 'Penghasilan chat',
  gift_send: 'Kirim gift',
  gift_income: 'Penghasilan gift',
  admin_topup: 'Top up',
  seller_topup: 'Top up dari seller',
  seller_stock: 'Stok koin seller',
  seller_transfer_out: 'TF Coin ke user',
  first_topup_bonus: 'Bonus top up pertama',
  checkin: 'Check-in harian',
  admin_adjust: 'Penyesuaian admin',
  admin_diamond: 'Diamond dari admin',
  admin_diamond_adjust: 'Penyesuaian diamond admin',
  withdraw_hold: 'Penarikan diamond',
  withdraw_refund: 'Penarikan dikembalikan',
  account_deleted: 'Akun dihapus',
  weekly_task: 'Hadiah tugas mingguan',
  weekly_task_fix: 'Koreksi hadiah tugas mingguan',
  task_reward: 'Hadiah tugas',
  media_unlock: 'Buka foto/video privat',
  topup: 'Top up koin',
  salary_reward: 'Imbalan gaji pokok',
  free_card_income: 'Penghasilan kartu gratis',
  referral_reward: 'Imbalan undangan',
  referral_welcome: 'Hadiah undangan',
  weekly_rank_reward: 'Hadiah peringkat mingguan',
  jackpot_win: 'Kemenangan jackpot',
};

type Kind = '' | 'spend' | 'topup' | 'reward' | 'refund' | 'income' | 'withdraw';
const TABS_USER: { key: Kind; label: string }[] = [
  { key: '', label: 'Semua' },
  { key: 'spend', label: 'Konsumsi' },
  { key: 'topup', label: 'Top up' },
  { key: 'reward', label: 'Imbalan' },
  { key: 'refund', label: 'Pengembalian' },
];
const TABS_HOST: { key: Kind; label: string }[] = [
  { key: '', label: 'Semua' },
  { key: 'income', label: 'Penghasilan' },
  { key: 'withdraw', label: 'Penarikan' },
  { key: 'reward', label: 'Imbalan' },
];

const pad = (n: number) => String(n).padStart(2, '0');
const monthKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const DAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const monthLabel = (k: string) => `${MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`;
const lastMonths = (n: number) => {
  const now = new Date();
  return Array.from({ length: n }, (_, i) => monthKey(new Date(now.getFullYear(), now.getMonth() - i, 1)));
};
const dayKey = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const dayLabel = (iso: string) => {
  const d = new Date(iso);
  return `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
};
type Row = { type: 'head'; key: string; label: string } | { type: 'item'; key: string; item: LedgerEntry };

export default function WalletScreen() {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const isHost = user?.role === 'host';
  const currency = isHost ? 'diamond' : 'coin';
  const tabs = isHost ? TABS_HOST : TABS_USER;
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [kind, setKind] = useState<Kind>('');
  const [month, setMonth] = useState(monthKey(new Date()));
  const [items, setItems] = useState<LedgerEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const busy = useRef(false);
  const months = useMemo(() => lastMonths(6), []);

  const fetchPage = useCallback(
    async (before?: number) => {
      const q = new URLSearchParams({ currency, month });
      if (kind) q.set('kind', kind);
      if (before) q.set('before', String(before));
      return api.get<LedgerEntry[]>(`/api/wallet/ledger?${q.toString()}`).catch(() => [] as LedgerEntry[]);
    },
    [currency, kind, month]
  );

  const reload = useCallback(async () => {
    const [w, l] = await Promise.all([api.get<Wallet>('/api/wallet').catch(() => null), fetchPage()]);
    if (w) setWallet(w);
    setItems(l);
    setMore(l.length >= 50);
  }, [fetchPage]);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setItems([]);
    fetchPage().then((l) => {
      if (!live) return;
      setItems(l);
      setMore(l.length >= 50);
      setLoading(false);
    });
    return () => {
      live = false;
    };
  }, [fetchPage]);

  useFocusEffect(
    useCallback(() => {
      api.get<Wallet>('/api/wallet').then(setWallet).catch(() => {});
    }, [])
  );

  const loadMore = async () => {
    if (busy.current || !more || !items.length) return;
    busy.current = true;
    const r = await fetchPage(items[items.length - 1].id);
    setItems((cur) => [...cur, ...r.filter((x) => !cur.some((y) => y.id === x.id))]);
    setMore(r.length >= 50);
    busy.current = false;
  };

  // Kelompokkan per hari: judul "Hari, tgl bulan tahun", tiap baris menampilkan jam
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    let last = '';
    for (const it of items) {
      const k = dayKey(it.createdAt);
      if (k !== last) {
        out.push({ type: 'head', key: `h${k}`, label: dayLabel(it.createdAt) });
        last = k;
      }
      out.push({ type: 'item', key: String(it.id), item: it });
    }
    return out;
  }, [items]);

  return (
    <View style={{ flex: 1, backgroundColor: '#140B2A' }}>
      <Image source={require('../../../assets/home/bg.webp')} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="top" pointerEvents="none" />
      <DarkStatus />
      <FlatList
        data={rows}
        keyExtractor={(r) => r.key}
        contentContainerStyle={{ paddingBottom: 24 }}
        onEndReached={loadMore}
        onEndReachedThreshold={0.5}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            colors={['#A855F7']}
            tintColor="#F5C453"
            onRefresh={async () => {
              setRefreshing(true);
              await reload();
              setRefreshing(false);
            }}
          />
        }
        ListHeaderComponent={
          <View style={{ paddingTop: insets.top + 12, gap: 14 }}>
            <Text style={[s.title, { paddingHorizontal: 16 }]}>Dompet</Text>
            <View style={{ paddingHorizontal: 16 }}>
              {!isHost ? (
                <LinearGradient colors={['#5B1FA8', '#2E0F5E']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.card}>
                  <Text style={s.cardLabel}>Saldo koin</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Image source={require('../../../assets/home/coin.webp')} style={{ width: 26, height: 26 }} contentFit="contain" />
                    <Text style={s.cardValue}>{number(wallet?.coins ?? user?.coins ?? 0)}</Text>
                  </View>
                  {wallet?.heldCoins ? <Text style={s.cardSub}>{number(wallet.heldCoins)} koin sedang ditahan menunggu balasan host</Text> : null}
                  <Pressable style={s.topup} onPress={() => router.push('/topup')}>
                    <Ionicons name="add-circle" size={18} color="#4A2A00" />
                    <Text style={s.topupText}>Top up</Text>
                  </Pressable>
                </LinearGradient>
              ) : (
                <LinearGradient colors={['#5B1FA8', '#2E0F5E']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.diamond}>
                  <View style={s.glowA} />
                  <View style={s.glowB} />
                  <View style={s.diamondIcon}>
                    <Diamond size={26} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.diamondLabel}>Penghasilan (diamond)</Text>
                    <Text style={s.diamondValue}>{number(wallet?.diamonds ?? 0)}</Text>
                  </View>
                  <Pressable onPress={() => router.push('/withdraw')} style={({ pressed }) => [s.withdrawBtn, pressed && { opacity: 0.85 }]}>
                    <Text style={s.withdrawText}>Tarik</Text>
                    <Ionicons name="chevron-forward" size={14} color="#4A2A00" />
                  </Pressable>
                </LinearGradient>
              )}
            </View>

            <Text style={[s.section, { paddingHorizontal: 16 }]}>Riwayat</Text>
            {/* Kategori */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
              {tabs.map((tb) => (
                <Pressable key={tb.key} onPress={() => setKind(tb.key)} style={[s.chip, kind === tb.key && s.chipOn]}>
                  <Text style={[s.chipText, kind === tb.key && s.chipTextOn]}>{tb.label}</Text>
                </Pressable>
              ))}
            </ScrollView>
            {/* Bulan */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
              {months.map((m) => (
                <Pressable key={m} onPress={() => setMonth(m)} style={[s.month, month === m && s.monthOn]}>
                  <Text style={[s.monthText, month === m && s.monthTextOn]}>{monthLabel(m)}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        }
        ListEmptyComponent={loading ? <ActivityIndicator color="#F5C453" style={{ marginTop: 30 }} /> : <Empty dark icon="receipt-outline" title="Belum ada transaksi" subtitle={`Tidak ada transaksi di ${monthLabel(month)}`} />}
        renderItem={({ item: r }) =>
          r.type === 'head' ? (
            <Text style={s.dayHead}>{r.label}</Text>
          ) : (
            <View style={s.row}>
              <View style={{ flex: 1 }}>
                <Text style={s.reason}>{REASONS[r.item.reason] ?? r.item.reason}</Text>
                <Text style={s.date}>{new Date(r.item.createdAt).toTimeString().slice(0, 8)}</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                <Text style={[s.amount, { color: r.item.amount > 0 ? colors.online : '#fff' }]}>
                  {r.item.amount > 0 ? '+' : ''}
                  {number(r.item.amount)}
                </Text>
                {r.item.currency === 'coin' ? <Image source={require('../../../assets/home/coin.webp')} style={{ width: 16, height: 16 }} contentFit="contain" /> : <Diamond size={15} />}
              </View>
            </View>
          )
        }
      />
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  withdrawBtn: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingLeft: 16, paddingRight: 10, height: 34, borderRadius: radius.pill, backgroundColor: '#F5C453', justifyContent: 'center' },
  withdrawText: { color: '#4A2A00', fontWeight: '800', fontSize: 13 },
  title: { fontSize: 20, fontWeight: '800', color: '#fff' },
  card: { borderRadius: radius.lg, paddingHorizontal: 16, paddingVertical: 14, gap: 4, borderWidth: 1.5, borderColor: 'rgba(245,196,83,0.7)' },
  cardLabel: { color: 'rgba(255,255,255,0.85)', fontWeight: '500', fontSize: 12 },
  cardValue: { color: '#fff', fontSize: 26, fontWeight: '800' },
  cardSub: { color: 'rgba(255,255,255,0.85)', fontSize: 11 },
  topup: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#F5C453', paddingHorizontal: 16, height: 32, borderRadius: radius.pill, marginTop: 4 },
  topupText: { color: '#4A2A00', fontWeight: '800', fontSize: 13 },
  diamond: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 16, borderRadius: 20, overflow: 'hidden', borderWidth: 1.5, borderColor: 'rgba(245,196,83,0.7)', shadowColor: '#A855F7', shadowOpacity: 0.5, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
  glowA: { position: 'absolute', width: 130, height: 130, borderRadius: 65, backgroundColor: 'rgba(255,255,255,0.10)', right: -30, top: -50 },
  glowB: { position: 'absolute', width: 90, height: 90, borderRadius: 45, backgroundColor: 'rgba(245,196,83,0.10)', left: 60, bottom: -50 },
  diamondIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  diamondLabel: { color: 'rgba(255,255,255,0.85)', fontWeight: '500', fontSize: 12 },
  diamondValue: { color: '#fff', fontSize: 26, fontWeight: '800', marginTop: 1 },
  section: { fontSize: 15, fontWeight: '800', color: '#fff', marginTop: 4 },
  chips: { gap: 8, paddingHorizontal: 16 },
  chip: { paddingHorizontal: 16, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(60,20,110,0.55)', borderWidth: 1, borderColor: 'rgba(245,196,83,0.45)' },
  chipOn: { backgroundColor: '#F5C453', borderColor: '#F5C453' },
  chipText: { color: '#E9DFFF', fontWeight: '600', fontSize: 13 },
  chipTextOn: { color: '#4A2A00', fontWeight: '800' },
  month: { paddingHorizontal: 12, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)' },
  monthOn: { borderColor: '#F5C453', backgroundColor: 'rgba(245,196,83,0.18)' },
  monthText: { color: '#B9ABDD', fontSize: 12, fontWeight: '600' },
  monthTextOn: { color: '#F5C453', fontWeight: '800' },
  dayHead: { color: '#F5C453', fontSize: 12, fontWeight: '800', paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 11, marginHorizontal: 12, marginTop: 6, borderRadius: 16, backgroundColor: 'rgba(40,12,80,0.55)', borderWidth: 1, borderColor: 'rgba(245,196,83,0.22)' },
  reason: { color: '#fff', fontWeight: '600', fontSize: 14 },
  date: { color: '#9B8BC9', fontSize: 11, marginTop: 2 },
  amount: { fontWeight: '800', fontSize: 15 },
});
