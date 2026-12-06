import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, StyleSheet, View } from 'react-native';
import { DarkStatus } from '@/components/DarkStatus';
import { Text } from '@/components/I18nText';
import { Coin, Empty, Loading, ScreenHeader } from '@/components/ui';
import { useAuth } from '@/context/auth';
import { api, errorMessage } from '@/lib/api';
import { number } from '@/lib/format';
import { usePalette, type Palette } from '@/lib/palette';
import { radius } from '@/lib/theme';
import type { CoinPackage, TopupInfo } from '@/lib/types';

type Method = 'qris' | 'gopay' | 'shopeepay' | 'bank' | 'all';
const METHODS: { key: Method; label: string; sub: string; icon: React.ComponentProps<typeof Ionicons>['name']; tint: string }[] = [
  { key: 'qris', label: 'QRIS', sub: 'Semua e-wallet & m-banking', icon: 'qr-code', tint: '#EF4444' },
  { key: 'gopay', label: 'GoPay', sub: 'Bayar lewat Gojek', icon: 'wallet', tint: '#10B981' },
  { key: 'shopeepay', label: 'ShopeePay', sub: 'Bayar lewat Shopee', icon: 'bag-handle', tint: '#F97316' },
  { key: 'bank', label: 'Transfer bank', sub: 'Virtual account BCA, BNI, BRI, Mandiri, Permata', icon: 'business', tint: '#3B82F6' },
  { key: 'all', label: 'Metode lain', sub: 'Lihat semua pilihan pembayaran', icon: 'ellipsis-horizontal-circle', tint: '#A78BFA' },
];

// Halaman pilih metode pembayaran untuk satu paket koin. Setelah memilih, halaman Midtrans terbuka;
// app menunggu status lunas (cek tiap 4 detik, maks 10 menit) lalu menambah saldo otomatis.
export default function TopupPay() {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const { id, promo } = useLocalSearchParams<{ id: string; promo?: string }>();
  const isPromo = promo === '1';
  const { refreshMe } = useAuth();
  const [pack, setPack] = useState<CoinPackage | null>(null);
  const [bonus, setBonus] = useState(0);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<Method | null>(null);
  const [waiting, setWaiting] = useState<string | null>(null);
  const polls = useRef(0);

  useEffect(() => {
    api
      .get<TopupInfo>('/api/packages')
      .then((r) => {
        if (isPromo) {
          if (!r.promo || r.promo.purchased) return setFailed(true);
          const total = r.promo.days.reduce((a, b) => a + b, 0);
          setPack({ id: r.promo.id, coins: total, priceIdr: r.promo.priceIdr, priceUsdCents: 0, badge: null });
          return;
        }
        const p = r.packages.find((x) => String(x.id) === String(id));
        if (!p) return setFailed(true);
        setPack(p);
        const fb = r.firstBonus;
        setBonus(fb && fb.eligible && fb.percent > 0 ? Math.min(fb.max, Math.floor((p.coins * fb.percent) / 100)) : 0);
      })
      .catch(() => setFailed(true));
  }, [id, isPromo]);

  useEffect(() => {
    if (!waiting) return;
    polls.current = 0;
    const t = setInterval(async () => {
      polls.current += 1;
      try {
        const r = await api.get<{ status: string; coins: number; bonusCoins: number; promo?: boolean }>(`/api/packages/orders/${waiting}`);
        if (r.status === 'paid') {
          setWaiting(null);
          refreshMe();
          if (r.promo) Alert.alert('Promo aktif', `Pembayaran diterima. Koin hari pertama sudah masuk ke saldomu. Login lagi besok dan klaim koin hari berikutnya di layar Top up.`, [{ text: 'OK', onPress: () => router.back() }]);
          else Alert.alert('Top up berhasil', `${number(r.coins)} koin${r.bonusCoins ? ` + ${number(r.bonusCoins)} bonus` : ''} sudah masuk ke saldomu.`, [{ text: 'OK', onPress: () => router.back() }]);
        } else if (r.status === 'failed' || r.status === 'expired') {
          setWaiting(null);
          Alert.alert('Pembayaran tidak selesai', 'Pesanan dibatalkan atau kedaluwarsa. Silakan pilih metode lagi.');
        }
      } catch {
        // abaikan, coba lagi
      }
      if (polls.current >= 150) setWaiting(null);
    }, 4000);
    return () => clearInterval(t);
  }, [waiting, refreshMe]);

  const pay = useCallback(
    async (m: Method) => {
      if (!pack || busy) return;
      setBusy(m);
      try {
        const r = await api.post<{ orderId: string; redirectUrl: string }>(isPromo ? `/api/packages/promo/${pack.id}/order` : `/api/packages/${pack.id}/order`, { method: m });
        setWaiting(r.orderId);
        await Linking.openURL(r.redirectUrl);
      } catch (e) {
        Alert.alert('Pembayaran gagal dibuat', errorMessage(e));
      } finally {
        setBusy(null);
      }
    },
    [pack, busy, isPromo]
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <DarkStatus />
      <ScreenHeader dark={colors.dark} title="Membayar" />
      {!pack ? (
        failed ? <Empty dark={colors.dark} icon="cloud-offline-outline" title="Paket tidak ditemukan" subtitle="Kembali dan pilih paket lagi" /> : <Loading />
      ) : (
        <View style={{ padding: 14, gap: 10 }}>
          <View style={s.summary}>
            <Coin size={32} />
            <View style={{ flex: 1 }}>
              <Text style={s.sumCoins}>{number(pack.coins)}</Text>
              {isPromo ? <Text style={s.sumSub}>koin, diklaim bertahap selama 3 hari</Text> : bonus > 0 ? <Text style={s.sumBonus}>+ {number(bonus)} bonus top up pertama</Text> : <Text style={s.sumSub}>koin</Text>}
            </View>
          </View>

          <Text style={s.title}>Pilih metode pembayaran</Text>

          {METHODS.map((m) => (
            <Pressable key={m.key} disabled={!!busy} onPress={() => pay(m.key)} style={({ pressed }) => [s.row, pressed && { opacity: 0.85 }]}>
              <View style={[s.mIcon, { backgroundColor: m.tint + '26' }]}>
                <Ionicons name={m.icon} size={18} color={m.tint} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.mLabel}>{m.label}</Text>
                <Text style={s.mSub}>{m.sub}</Text>
              </View>
              <LinearGradient colors={['#8B5CF6', '#C084FC']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.pill}>
                {busy === m.key ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.pillText}>Rp {number(pack.priceIdr)}</Text>}
              </LinearGradient>
            </Pressable>
          ))}

          {waiting ? (
            <View style={s.wait}>
              <ActivityIndicator color={colors.primary} />
              <Text style={s.waitText}>Menunggu pembayaran... Selesaikan di halaman pembayaran lalu kembali ke app. Koin masuk otomatis.</Text>
            </View>
          ) : null}
        </View>
      )}
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  summary: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: colors.dark ? 'rgba(251,146,60,0.08)' : '#FFF7E6', borderRadius: 16, borderWidth: 1, borderColor: colors.dark ? 'rgba(251,146,60,0.28)' : '#F8E3B5', padding: 12 },
  sumCoins: { color: colors.text, fontSize: 20, fontWeight: '500' },
  sumSub: { color: colors.textDim, fontSize: 12 },
  sumBonus: { color: '#F43F5E', fontSize: 11, fontWeight: '500', marginTop: 2 },
  title: { color: colors.textSub, fontSize: 13, textAlign: 'center', marginVertical: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.surface, borderRadius: 16, paddingLeft: 12, paddingRight: 10, paddingVertical: 9 },
  mIcon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  mLabel: { color: colors.text, fontSize: 13, fontWeight: '500' },
  mSub: { color: colors.textDim, fontSize: 10, marginTop: 1 },
  pill: { minWidth: 92, height: 30, borderRadius: 15, paddingHorizontal: 11, alignItems: 'center', justifyContent: 'center' },
  pillText: { color: '#fff', fontWeight: '500', fontSize: 12 },
  wait: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.dark ? 'rgba(167,139,250,0.16)' : '#F3E8FF', borderRadius: radius.md, padding: 12 },
  waitText: { flex: 1, color: colors.textSub, fontSize: 12, lineHeight: 17 },
});
