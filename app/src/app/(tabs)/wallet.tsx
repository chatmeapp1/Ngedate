import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState, useMemo } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { DarkStatus } from '@/components/DarkStatus';
import { Text } from '@/components/I18nText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Coin, Empty } from '@/components/ui';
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
  first_topup_bonus: 'Bonus top up pertama',
  checkin: 'Check-in harian',
  admin_adjust: 'Penyesuaian admin',
  withdraw_hold: 'Penarikan diamond',
  withdraw_refund: 'Penarikan dikembalikan',
  account_deleted: 'Akun dihapus',
  weekly_task: 'Hadiah tugas mingguan',
};

export default function WalletScreen() {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    const [w, l] = await Promise.all([
      api.get<Wallet>('/api/wallet').catch(() => null),
      api.get<LedgerEntry[]>('/api/wallet/ledger').catch(() => []),
    ]);
    if (w) setWallet(w);
    setLedger(l);
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const isHost = user?.role === 'host';

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <DarkStatus />
      <FlatList
        data={ledger}
        keyExtractor={(e) => String(e.id)}
        contentContainerStyle={{ paddingBottom: 24 }}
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
          <View style={{ paddingTop: insets.top + 12, paddingHorizontal: 16, gap: 14 }}>
            <Text style={s.title}>Dompet</Text>
            {!isHost ? (
            <LinearGradient colors={gradients.brand} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.card}>
              <Text style={s.cardLabel}>Saldo koin</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Coin size={20} />
                <Text style={s.cardValue}>{number(wallet?.coins ?? user?.coins ?? 0)}</Text>
              </View>
              {wallet?.heldCoins ? (
                <Text style={s.cardSub}>{number(wallet.heldCoins)} koin sedang ditahan menunggu balasan host</Text>
              ) : null}
              <Pressable style={s.topup} onPress={() => router.push('/topup')}>
                <Ionicons name="add-circle" size={18} color={colors.primary} />
                <Text style={s.topupText}>Top up</Text>
              </Pressable>
            </LinearGradient>
            ) : null}

            {isHost && (wallet?.coins ?? user?.coins ?? 0) > 0 ? (
              <View style={s.hostCoin}>
                <Coin size={20} />
                <View style={{ flex: 1 }}>
                  <Text style={s.hostCoinLabel}>Saldo koin (hadiah tugas)</Text>
                  <Text style={s.hostCoinValue}>{number(wallet?.coins ?? user?.coins ?? 0)}</Text>
                </View>
              </View>
            ) : null}

            {isHost ? (
              <LinearGradient colors={['#4C1D95', '#7C3AED', '#C084FC']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.diamond}>
                <View style={s.glowA} />
                <View style={s.glowB} />
                <View style={s.diamondIcon}>
                  <Text style={{ fontSize: 22 }}>💎</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.diamondLabel}>Penghasilan (diamond)</Text>
                  <Text style={s.diamondValue}>{number(wallet?.diamonds ?? 0)}</Text>
                </View>
                <Pressable onPress={() => router.push('/withdraw')} style={({ pressed }) => [s.withdrawBtn, pressed && { opacity: 0.85 }]}>
                  <Text style={s.withdrawText}>Tarik</Text>
                  <Ionicons name="chevron-forward" size={14} color="#C4B5FD" />
                </Pressable>
              </LinearGradient>
            ) : null}
            <Text style={s.section}>Riwayat</Text>
          </View>
        }
        ListEmptyComponent={<Empty dark={colors.dark} icon="receipt-outline" title="Belum ada transaksi" />}
        renderItem={({ item }) => (
          <View style={s.row}>
            <View style={{ flex: 1 }}>
              <Text style={s.reason}>{REASONS[item.reason] ?? item.reason}</Text>
              <Text style={s.date}>{new Date(item.createdAt).toLocaleString('id-ID')}</Text>
            </View>
            <Text style={[s.amount, { color: item.amount > 0 ? colors.online : colors.text }]}>
              {item.amount > 0 ? '+' : ''}
              {number(item.amount)} {item.currency === 'coin' ? 'koin' : '💎'}
            </Text>
          </View>
        )}
      />
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  withdrawBtn: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingLeft: 16, paddingRight: 10, height: 34, borderRadius: radius.pill, backgroundColor: '#fff', justifyContent: 'center' },
  withdrawText: { color: '#C4B5FD', fontWeight: '500', fontSize: 13 },
  hostCoin: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.surface, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 11 },
  hostCoinLabel: { color: colors.textSub, fontSize: 11.5 },
  hostCoinValue: { color: colors.text, fontSize: 18, fontWeight: '500' },
  title: { fontSize: 18, fontWeight: '500', color: colors.text },
  card: { borderRadius: radius.lg, paddingHorizontal: 16, paddingVertical: 14, gap: 4 },
  cardLabel: { color: 'rgba(255,255,255,0.85)', fontWeight: '400', fontSize: 12 },
  cardValue: { color: '#fff', fontSize: 24, fontWeight: '500' },
  cardSub: { color: 'rgba(255,255,255,0.85)', fontSize: 11 },
  topup: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#fff',
    paddingHorizontal: 16,
    height: 32,
    borderRadius: radius.pill,
    marginTop: 4,
  },
  topupText: { color: colors.primary, fontWeight: '500', fontSize: 13 },
  diamond: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 16, borderRadius: 20, overflow: 'hidden', shadowColor: '#7C3AED', shadowOpacity: 0.35, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 5 },
  glowA: { position: 'absolute', width: 130, height: 130, borderRadius: 65, backgroundColor: 'rgba(255,255,255,0.12)', right: -30, top: -50 },
  glowB: { position: 'absolute', width: 90, height: 90, borderRadius: 45, backgroundColor: 'rgba(255,255,255,0.08)', left: 60, bottom: -50 },
  diamondIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },
  diamondLabel: { color: 'rgba(255,255,255,0.85)', fontWeight: '400', fontSize: 12 },
  diamondValue: { color: '#fff', fontSize: 24, fontWeight: '500', marginTop: 1 },
  section: { fontSize: 13, fontWeight: '500', color: colors.textSub, marginTop: 6 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderColor: colors.border },
  reason: { color: colors.text, fontWeight: '400', fontSize: 13 },
  date: { color: colors.textDim, fontSize: 11, marginTop: 1 },
  amount: { fontWeight: '500', fontSize: 13 },
});
