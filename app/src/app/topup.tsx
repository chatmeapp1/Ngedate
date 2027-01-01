import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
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
import { IS_PLAY } from '@/lib/store';
import * as playBilling from '@/lib/playBilling';
import type { CoinPackage, TopupInfo } from '@/lib/types';

const bonusOf = (coins: number, fb?: { percent: number; max: number; eligible: boolean }) => (fb && fb.eligible && fb.percent > 0 ? Math.min(fb.max, Math.floor((coins * fb.percent) / 100)) : 0);

const priceText = (p: CoinPackage, currency: 'IDR' | 'USD') =>
  currency === 'IDR' ? `Rp ${number(p.priceIdr)}` : `$${(p.priceUsdCents / 100).toFixed(2)}`;

// Layar Top up: kartu paket dua kolom; ketuk paket -> halaman pilih metode pembayaran (Midtrans) atau WhatsApp admin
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

  // Versi Play Store: harga dari Google Play, hasil pembelian, dan pembelian yang tertunda diproses ulang
  const [playPrices, setPlayPrices] = useState<Record<string, string>>({});
  const [buying, setBuying] = useState<string | null>(null);
  useEffect(() => {
    if (!IS_PLAY) return;
    playBilling.setPurchaseListener((e) => {
      setBuying(null);
      if (e.type === 'done') {
        refreshMe?.();
        if (e.result.credited) Alert.alert('Top up berhasil', `${number(e.result.coins + e.result.bonus)} koin sudah masuk ke saldomu.`);
      } else if (e.type === 'pending') {
        Alert.alert('Menunggu pembayaran', 'Koin akan masuk otomatis setelah pembayaran selesai di Google Play.');
      } else if (e.type === 'error') {
        Alert.alert('Pembelian gagal', e.message);
      }
    });
    playBilling.recover().then((c) => {
      if (c > 0) {
        refreshMe?.();
        Alert.alert('Top up berhasil', `${number(c)} koin dari pembelian sebelumnya sudah masuk.`);
      }
    });
    return () => playBilling.setPurchaseListener(null);
  }, [refreshMe]);
  useEffect(() => {
    if (!IS_PLAY || !info?.packages.length) return;
    playBilling.prices(info.packages.map((p) => p.productId || `coins_${p.coins}`)).then(setPlayPrices);
  }, [info]);

  const buyPlay = async (p: CoinPackage) => {
    if (!user || buying) return;
    if (info && info.playBilling === false) return Alert.alert('Segera hadir', 'Pembelian koin lewat Google Play sedang disiapkan.');
    const id = p.productId || `coins_${p.coins}`;
    if (!playPrices[id]) return Alert.alert('Paket belum tersedia', 'Paket ini belum tersedia di Google Play. Coba lagi nanti.');
    setBuying(id);
    try {
      await playBilling.buy(id, user.id);
    } catch (e) {
      setBuying(null);
      Alert.alert('Pembelian gagal', errorMessage(e));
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

  const open = (p: CoinPackage) => {
    // Versi Play Store: pembelian koin wajib lewat Google Play Billing
    if (IS_PLAY) return buyPlay(p);
    if (!info?.pay) return chooseWa(p);
    router.push({ pathname: '/topup-pay', params: { id: String(p.id) } });
  };

  const [claiming, setClaiming] = useState<number | null>(null);
  const claim = async (day: number) => {
    if (claiming) return;
    setClaiming(day);
    try {
      const r = await api.post<{ coins: number }>(`/api/packages/promo/claim/${day}`);
      await refreshMe();
      load();
      Alert.alert('Koin diterima', `+${number(r.coins)} koin masuk ke saldomu.`);
    } catch (e) {
      Alert.alert('Belum bisa diklaim', errorMessage(e));
      load();
    } finally {
      setClaiming(null);
    }
  };

  const cur: 'IDR' | 'USD' = info?.pay ? 'IDR' : info?.currency ?? 'IDR';

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <DarkStatus />
      <ScreenHeader dark={colors.dark} title="Top up" />
      {!info ? (
        error ? <Empty dark={colors.dark} icon="cloud-offline-outline" title={error} subtitle="Periksa koneksi lalu buka lagi" /> : <Loading />
      ) : (
        <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: insets.bottom + 32, gap: 10 }}>
          <View style={s.balance}>
            <Text style={s.balanceLabel}>Koin saya</Text>
            <View style={s.balanceRow}>
              <Text style={s.balanceValue}>{number(user?.coins ?? 0)}</Text>
              <Coin size={20} />
            </View>
          </View>

          {info.promo && (info.pay || info.promo.purchased) ? (
            <LinearGradient colors={['#6D28D9', '#7C3AED', '#4F46E5']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.promo}>
              <Text style={s.promoHead}>
                {info.promo.purchased ? 'Promo aktif: klaim koinmu tiap hari' : 'Perlu login 3 hari berturut-turut untuk menerima'}
              </Text>
              <View style={s.dayRow}>
                {info.promo.days.map((c, i) => {
                  const st = info.promo!.status[i];
                  return (
                    <Pressable key={i} disabled={st !== 'claimable' || claiming !== null} onPress={() => claim(i + 1)} style={s.dayBox}>
                      <View style={s.dayTop}>
                        <Coin size={13} />
                        <Text style={s.dayCoins}>{number(c)}</Text>
                      </View>
                      <View style={[s.dayBottom, st === 'claimable' && { backgroundColor: '#22C55E' }, st === 'claimed' && { backgroundColor: '#6B7280' }]}>
                        <Text style={s.dayLabel}>{st === 'claimable' ? 'Klaim' : st === 'claimed' ? 'Diterima' : `Hari ${i + 1}`}</Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
              {!info.promo.purchased ? (
                <Pressable onPress={() => router.push({ pathname: '/topup-pay', params: { id: String(info.promo!.id), promo: '1' } })}>
                  <LinearGradient colors={['#FACC15', '#F97316', '#EC4899']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.promoBtn}>
                    <Text style={s.promoBtnText}>Rp {number(info.promo.priceIdr)}</Text>
                    {info.promo.originalPriceIdr > info.promo.priceIdr ? (
                      <Text style={s.promoStrike}>Rp {number(info.promo.originalPriceIdr)}</Text>
                    ) : null}
                    {info.promo.originalPriceIdr > info.promo.priceIdr ? (
                      <View style={s.promoOff}>
                        <Text style={s.promoOffText}>{Math.round((1 - info.promo.priceIdr / info.promo.originalPriceIdr) * 100)}%</Text>
                      </View>
                    ) : null}
                  </LinearGradient>
                </Pressable>
              ) : null}
            </LinearGradient>
          ) : null}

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
          {!IS_PLAY && !info.contact && !info.pay ? (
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
                    <Coin size={36} />
                    <Text style={s.coins}>{number(p.coins)}</Text>
                    <View style={s.bonusSlot}>
                      {bonus > 0 ? (
                        <View style={s.bonusPill}>
                          <Text style={s.bonusText}>+{number(bonus)}</Text>
                          <Coin size={12} />
                        </View>
                      ) : null}
                    </View>
                    <LinearGradient colors={['#FB923C', '#F97316']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.price}>
                      <Text style={s.priceText}>
                        {IS_PLAY && buying === (p.productId || `coins_${p.coins}`) ? '...' : (IS_PLAY && playPrices[p.productId || `coins_${p.coins}`]) || priceText(p, cur)}
                      </Text>
                    </LinearGradient>
                  </Pressable>
                );
              })}
            </View>
          )}

          {IS_PLAY ? (
            <Text style={s.footer}>Pembayaran lewat Google Play. Koin masuk ke akun dengan ID {user?.id} setelah pembayaran berhasil.</Text>
          ) : info.pay ? (
            <>
              <Text style={s.footer}>Pembayaran otomatis. Koin masuk ke akun dengan ID {user?.id} setelah pembayaran diterima.</Text>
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
  balance: { backgroundColor: colors.surface, borderRadius: radius.lg, paddingHorizontal: 16, paddingVertical: 11, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  balanceLabel: { color: colors.textSub, fontSize: 13, fontWeight: '400' },
  balanceRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  balanceValue: { color: colors.text, fontSize: 20, fontWeight: '500' },
  promo: { borderRadius: radius.lg, paddingHorizontal: 14, paddingVertical: 10, gap: 2 },
  promoTitle: { color: '#fff', fontSize: 13, fontWeight: '500' },
  promoSub: { color: 'rgba(255,255,255,0.9)', fontSize: 10.5, lineHeight: 14 },
  promoHead: { color: '#fff', fontSize: 12.5, fontWeight: '500', textAlign: 'center' },
  dayRow: { flexDirection: 'row', gap: 8 },
  dayBox: { flex: 1, borderRadius: 10, overflow: 'hidden', borderWidth: 1.5, borderColor: '#FB923C', backgroundColor: '#fff' },
  dayTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: 6 },
  dayCoins: { color: '#111', fontSize: 12.5, fontWeight: '500' },
  dayBottom: { backgroundColor: '#F97316', alignItems: 'center', paddingVertical: 4 },
  dayLabel: { color: '#fff', fontSize: 11, fontWeight: '500' },
  promoBtn: { height: 36, borderRadius: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 14 },
  promoBtnText: { color: '#fff', fontSize: 14, fontWeight: '500' },
  promoStrike: { color: 'rgba(255,255,255,0.8)', fontSize: 11, textDecorationLine: 'line-through' },
  promoOff: { position: 'absolute', right: 6, top: -8, backgroundColor: '#F43F5E', borderRadius: 10, paddingHorizontal: 7, paddingVertical: 2 },
  promoOffText: { color: '#fff', fontSize: 10, fontWeight: '500' },
  note: { flexDirection: 'row', gap: 10, backgroundColor: colors.dark ? 'rgba(167,139,250,0.16)' : '#F3E8FF', borderRadius: radius.md, padding: 12, alignItems: 'flex-start' },
  noteText: { flex: 1, color: colors.textSub, fontSize: 12, lineHeight: 17, fontWeight: '400' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10 },
  pack: {
    width: '48.5%',
    alignItems: 'center',
    backgroundColor: colors.dark ? 'rgba(251,146,60,0.08)' : '#FDF2EC',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.dark ? 'rgba(251,146,60,0.28)' : '#F8D9C8',
    paddingTop: 14,
    paddingBottom: 10,
    paddingHorizontal: 10,
    gap: 2,
    overflow: 'hidden',
  },
  coins: { fontSize: 18, fontWeight: '500', color: colors.text, marginTop: 2 },
  bonusSlot: { height: 22, justifyContent: 'center' },
  bonusPill: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.dark ? 'rgba(244,63,94,0.18)' : '#FDE4DC', borderRadius: radius.pill, paddingHorizontal: 9, height: 20 },
  bonusText: { color: '#F43F5E', fontSize: 11.5, fontWeight: '500' },
  price: { alignSelf: 'stretch', height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  priceText: { color: '#fff', fontWeight: '500', fontSize: 13 },
  badge: { position: 'absolute', top: 6, right: 6, backgroundColor: '#EC4899', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 10 },
  badgeText: { color: '#fff', fontSize: 9.5, fontWeight: '500' },
  footer: { color: colors.textDim, fontSize: 11, lineHeight: 16, textAlign: 'center', marginTop: 4 },
});
