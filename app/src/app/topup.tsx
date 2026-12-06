import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Coin, Empty, Loading, ScreenHeader } from '@/components/ui';
import { useAuth } from '@/context/auth';
import { api, errorMessage } from '@/lib/api';
import { number } from '@/lib/format';
import { DarkStatus } from '@/components/DarkStatus';
import { usePalette, type Palette } from '@/lib/palette';
import { gradients, radius } from '@/lib/theme';
import type { CoinPackage, TopupInfo } from '@/lib/types';

const bonusOf = (coins: number, fb?: { percent: number; max: number; eligible: boolean }) => (fb && fb.eligible && fb.percent > 0 ? Math.min(fb.max, Math.floor((coins * fb.percent) / 100)) : 0);

const priceText = (p: CoinPackage, currency: 'IDR' | 'USD') =>
  currency === 'IDR' ? `Rp ${number(p.priceIdr)}` : `$${(p.priceUsdCents / 100).toFixed(2)}`;

// Layar Top up: pilih paket, lalu pesan lewat WhatsApp admin (pesan sudah terisi paket & ID akun)
export default function Topup() {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const { user, refreshMe } = useAuth();
  const [info, setInfo] = useState<TopupInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .get<TopupInfo>('/api/packages')
      .then((r) => {
        setInfo(r);
        setError(null);
      })
      .catch((e) => setError(errorMessage(e)));
  }, []);

  useFocusEffect(load);

  // Pesanan Midtrans yang sedang ditunggu: cek status tiap 4 detik sampai lunas/gagal (maks 10 menit)
  const [waiting, setWaiting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const polls = useRef(0);
  useEffect(() => {
    if (!waiting) return;
    polls.current = 0;
    const t = setInterval(async () => {
      polls.current += 1;
      try {
        const r = await api.get<{ status: string; coins: number; bonusCoins: number }>(`/api/packages/orders/${waiting}`);
        if (r.status === 'paid') {
          setWaiting(null);
          refreshMe();
          load();
          Alert.alert('Top up berhasil', `${number(r.coins)} koin${r.bonusCoins ? ` + ${number(r.bonusCoins)} bonus` : ''} sudah masuk ke saldomu.`);
        } else if (r.status === 'failed' || r.status === 'expired') {
          setWaiting(null);
          Alert.alert('Pembayaran tidak selesai', 'Pesanan dibatalkan atau kedaluwarsa. Silakan pilih paket lagi.');
        }
      } catch {
        // abaikan, coba lagi
      }
      if (polls.current >= 150) setWaiting(null);
    }, 4000);
    return () => clearInterval(t);
  }, [waiting, refreshMe, load]);

  const pay = async (p: CoinPackage) => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await api.post<{ orderId: string; redirectUrl: string }>(`/api/packages/${p.id}/order`);
      setWaiting(r.orderId);
      await Linking.openURL(r.redirectUrl);
    } catch (e) {
      Alert.alert('Pembayaran gagal dibuat', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const chooseWa = async (p: CoinPackage) => {
    if (!info?.contact) {
      Alert.alert('Pemesanan belum tersedia', 'Kontak admin untuk top up belum diatur. Coba lagi nanti.');
      return;
    }
    const text =
      `Halo admin, saya ingin top up paket ${number(p.coins)} koin (${priceText(p, info.currency)}).\n` +
      `ID akun saya: ${user?.id}.`;
    try {
      await Linking.openURL(`https://wa.me/${info.contact}?text=${encodeURIComponent(text)}`);
    } catch {
      Alert.alert('WhatsApp tidak bisa dibuka', 'Pastikan WhatsApp terpasang di HP ini.');
    }
  };

  const order = (p: CoinPackage) => {
    if (!info?.pay) return chooseWa(p);
    Alert.alert('Bayar paket ini?', `${number(p.coins)} koin · Rp ${number(p.priceIdr)}\nPembayaran lewat QRIS, e-wallet, atau transfer bank. Koin masuk otomatis setelah bayar.`, [
      { text: 'Batal', style: 'cancel' },
      { text: 'Bayar', onPress: () => pay(p) },
    ]);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <DarkStatus />
      <ScreenHeader dark={colors.dark} title="Top up koin" />
      {!info ? (
        error ? <Empty dark={colors.dark} icon="cloud-offline-outline" title={error} subtitle="Periksa koneksi lalu buka lagi" /> : <Loading />
      ) : (
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 32, gap: 8 }}>
          <LinearGradient colors={gradients.brand} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.balance}>
            <Text style={s.balanceLabel}>Saldo koinmu</Text>
            <View style={s.balanceRow}>
              <Coin size={20} />
              <Text style={s.balanceValue}>{number(user?.coins ?? 0)}</Text>
            </View>
          </LinearGradient>

          {info.firstBonus?.eligible ? (
            <LinearGradient colors={['#F59E0B', '#EF4444']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.promo}>
              <Ionicons name="gift" size={18} color="#fff" />
              <View style={{ flex: 1 }}>
                <Text style={s.promoTitle}>Bonus top up pertama +{info.firstBonus.percent}% koin</Text>
                <Text style={s.promoSub}>Berlaku sekali untuk top up pertamamu (maksimal {number(info.firstBonus.max)} koin bonus).</Text>
              </View>
            </LinearGradient>
          ) : null}

          {info.note ? (
            <View style={s.note}>
              <Ionicons name="information-circle-outline" size={20} color={colors.primary} />
              <Text style={s.noteText}>{info.note}</Text>
            </View>
          ) : null}
          {!info.contact && !info.pay ? (
            <View style={[s.note, { backgroundColor: colors.dark ? 'rgba(245,158,11,0.16)' : '#FEF3C7' }]}>
              <Ionicons name="alert-circle-outline" size={20} color="#B45309" />
              <Text style={[s.noteText, { color: colors.dark ? '#FCD34D' : '#92400E' }]}>Pemesanan belum dibuka. Kontak admin belum diatur.</Text>
            </View>
          ) : null}

          {info.packages.length === 0 ? (
            <Empty icon="pricetags-outline" title="Belum ada paket koin" />
          ) : (
            info.packages.map((p) => (
              <Pressable key={p.id} onPress={() => order(p)} style={({ pressed }) => [s.pack, pressed && { opacity: 0.85 }]}>
                {p.badge ? (
                  <View style={s.badge}>
                    <Text style={s.badgeText}>{p.badge}</Text>
                  </View>
                ) : null}
                <View style={s.coinCircle}>
                  <Coin size={22} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.coins}>{number(p.coins)}</Text>
                  <Text style={s.coinsLabel}>koin</Text>
                  {bonusOf(p.coins, info.firstBonus) > 0 ? <Text style={s.bonusText}>+ {number(bonusOf(p.coins, info.firstBonus))} bonus</Text> : null}
                </View>
                <LinearGradient colors={gradients.brand} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.price}>
                  <Text style={s.priceText}>{priceText(p, info.currency)}</Text>
                </LinearGradient>
              </Pressable>
            ))
          )}

          {waiting ? (
            <View style={s.note}>
              <Ionicons name="time-outline" size={20} color={colors.primary} />
              <Text style={s.noteText}>Menunggu pembayaran... Selesaikan pembayaran di halaman Midtrans, lalu kembali ke app. Koin masuk otomatis.</Text>
            </View>
          ) : null}
          {info.pay ? (
            <>
              <Text style={s.footer}>Pembayaran otomatis lewat Midtrans. Koin masuk ke akun dengan ID {user?.id} setelah pembayaran diterima.</Text>
              {info.contact ? (
                <Pressable onPress={() => Linking.openURL(`https://wa.me/${info.contact}?text=${encodeURIComponent(`Halo admin, ID akun saya: ${user?.id}. Saya butuh bantuan top up.`)}`).catch(() => {})}>
                  <Text style={[s.footer, { color: colors.primary }]}>Ada kendala? Hubungi admin lewat WhatsApp</Text>
                </Pressable>
              ) : null}
            </>
          ) : (
            <Text style={s.footer}>
              Pembayaran dikonfirmasi manual oleh admin lewat WhatsApp. Koin masuk ke akun dengan ID {user?.id} setelah pembayaran diterima.
            </Text>
          )}
        </ScrollView>
      )}
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  balance: { borderRadius: radius.lg, paddingHorizontal: 16, paddingVertical: 12, gap: 2 },
  balanceLabel: { color: 'rgba(255,255,255,0.85)', fontWeight: '400', fontSize: 12 },
  balanceRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  balanceValue: { color: '#fff', fontSize: 22, fontWeight: '500' },
  promo: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 9 },
  promoTitle: { color: '#fff', fontSize: 13, fontWeight: '500' },
  promoSub: { color: 'rgba(255,255,255,0.92)', fontSize: 11, marginTop: 1 },
  bonusText: { fontSize: 11, color: colors.dark ? '#FBBF24' : '#D97706', fontWeight: '500', marginTop: 1 },
  note: { flexDirection: 'row', gap: 10, backgroundColor: colors.dark ? 'rgba(167,139,250,0.16)' : '#F3E8FF', borderRadius: radius.md, padding: 12, alignItems: 'flex-start' },
  noteText: { flex: 1, color: colors.textSub, fontSize: 12, lineHeight: 17, fontWeight: '400' },
  pack: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  coinCircle: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.dark ? 'rgba(245,179,1,0.16)' : '#FFF7E0', alignItems: 'center', justifyContent: 'center' },
  coins: { fontSize: 15, fontWeight: '500', color: colors.text },
  coinsLabel: { fontSize: 11, color: colors.textDim, fontWeight: '400', marginTop: -1 },
  price: { paddingHorizontal: 13, height: 32, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  priceText: { color: '#fff', fontWeight: '500', fontSize: 12 },
  badge: { position: 'absolute', top: 0, right: 0, backgroundColor: colors.pink, paddingHorizontal: 10, paddingVertical: 2, borderBottomLeftRadius: 10 },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: '500' },
  footer: { color: colors.textDim, fontSize: 11, lineHeight: 16, textAlign: 'center', marginTop: 4 },
});
