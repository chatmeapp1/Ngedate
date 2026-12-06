import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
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

// Layar Top up: kartu paket dua kolom; ketuk paket -> halaman pilih metode pembayaran (Midtrans) atau WhatsApp admin
export default function Topup() {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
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

  const open = (p: CoinPackage) => {
    if (!info?.pay) return chooseWa(p);
    router.push({ pathname: '/topup-pay', params: { id: String(p.id) } });
  };

  const cur: 'IDR' | 'USD' = info?.pay ? 'IDR' : info?.currency ?? 'IDR';

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <DarkStatus />
      <ScreenHeader dark={colors.dark} title="Top up" />
      {!info ? (
        error ? <Empty dark={colors.dark} icon="cloud-offline-outline" title={error} subtitle="Periksa koneksi lalu buka lagi" /> : <Loading />
      ) : (
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 32, gap: 12 }}>
          <View style={s.balance}>
            <Text style={s.balanceLabel}>Koin saya</Text>
            <View style={s.balanceRow}>
              <Text style={s.balanceValue}>{number(user?.coins ?? 0)}</Text>
              <Coin size={28} />
            </View>
          </View>

          {info.firstBonus?.eligible ? (
            <LinearGradient colors={['#6D28D9', '#7C3AED', '#4F46E5']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.promo}>
              <Text style={s.promoTitle}>Bonus top up pertama +{info.firstBonus.percent}% koin</Text>
              <Text style={s.promoSub}>Berlaku sekali untuk top up pertamamu (maksimal {number(info.firstBonus.max)} koin bonus).</Text>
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
            <Empty dark={colors.dark} icon="pricetags-outline" title="Belum ada paket koin" />
          ) : (
            <View style={s.grid}>
              {info.packages.map((p) => {
                const bonus = bonusOf(p.coins, info.firstBonus);
                return (
                  <Pressable key={p.id} onPress={() => open(p)} style={({ pressed }) => [s.pack, pressed && { opacity: 0.85 }]}>
                    {p.badge ? (
                      <View style={s.badge}>
                        <Text style={s.badgeText}>{p.badge}</Text>
                      </View>
                    ) : null}
                    <Coin size={52} />
                    <Text style={s.coins}>{number(p.coins)}</Text>
                    <View style={s.bonusSlot}>
                      {bonus > 0 ? (
                        <View style={s.bonusPill}>
                          <Text style={s.bonusText}>+{number(bonus)}</Text>
                          <Coin size={14} />
                        </View>
                      ) : null}
                    </View>
                    <LinearGradient colors={['#FB923C', '#F97316']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.price}>
                      <Text style={s.priceText}>{priceText(p, cur)}</Text>
                    </LinearGradient>
                  </Pressable>
                );
              })}
            </View>
          )}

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
  balance: { backgroundColor: colors.surface, borderRadius: radius.lg, paddingHorizontal: 18, paddingVertical: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  balanceLabel: { color: colors.textSub, fontSize: 15, fontWeight: '400' },
  balanceRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  balanceValue: { color: colors.text, fontSize: 26, fontWeight: '500' },
  promo: { borderRadius: radius.lg, paddingHorizontal: 16, paddingVertical: 14, gap: 4 },
  promoTitle: { color: '#fff', fontSize: 15, fontWeight: '500' },
  promoSub: { color: 'rgba(255,255,255,0.9)', fontSize: 11.5, lineHeight: 16 },
  note: { flexDirection: 'row', gap: 10, backgroundColor: colors.dark ? 'rgba(167,139,250,0.16)' : '#F3E8FF', borderRadius: radius.md, padding: 12, alignItems: 'flex-start' },
  noteText: { flex: 1, color: colors.textSub, fontSize: 12, lineHeight: 17, fontWeight: '400' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 12 },
  pack: {
    width: '48.5%',
    alignItems: 'center',
    backgroundColor: colors.dark ? 'rgba(251,146,60,0.08)' : '#FDF2EC',
    borderRadius: 26,
    borderWidth: 1,
    borderColor: colors.dark ? 'rgba(251,146,60,0.28)' : '#F8D9C8',
    paddingTop: 22,
    paddingBottom: 14,
    paddingHorizontal: 12,
    gap: 4,
    overflow: 'hidden',
  },
  coins: { fontSize: 28, fontWeight: '500', color: colors.text, marginTop: 4 },
  bonusSlot: { height: 30, justifyContent: 'center' },
  bonusPill: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.dark ? 'rgba(244,63,94,0.18)' : '#FDE4DC', borderRadius: radius.pill, paddingHorizontal: 12, height: 26 },
  bonusText: { color: '#F43F5E', fontSize: 14, fontWeight: '500' },
  price: { alignSelf: 'stretch', height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  priceText: { color: '#fff', fontWeight: '500', fontSize: 16 },
  badge: { position: 'absolute', top: 8, right: 8, backgroundColor: '#EC4899', paddingHorizontal: 9, paddingVertical: 3, borderRadius: 12 },
  badgeText: { color: '#fff', fontSize: 10.5, fontWeight: '500' },
  footer: { color: colors.textDim, fontSize: 11, lineHeight: 16, textAlign: 'center', marginTop: 4 },
});
