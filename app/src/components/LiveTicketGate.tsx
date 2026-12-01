import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GiftIcon } from '@/components/GiftIcon';
import { Text } from '@/components/I18nText';
import { Coin } from '@/components/ui';
import { useAuth } from '@/context/auth';
import { ApiError, api, errorMessage } from '@/lib/api';
import { number } from '@/lib/format';
import { gradients, radius } from '@/lib/theme';
import type { LiveDetail } from '@/lib/types';

/** Layar "Room terkunci": penonton harus mengirim gift tiket untuk masuk. Dipasang menutupi seluruh layar live. */
export function LiveTicketGate({ detail, avatar, onPaid }: { detail: LiveDetail; avatar?: string; onPaid: () => Promise<void> | void }) {
  const insets = useSafeAreaInsets();
  const { user, refreshMe } = useAuth();
  const [busy, setBusy] = useState(false);
  const t = detail.ticket;
  if (!t) return null;
  const enough = (user?.coins ?? 0) >= t.price;
  const photo = detail.host.avatarUrl || avatar;

  const pay = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api.post(`/api/live/${detail.id}/ticket`, {});
      refreshMe().catch(() => {});
      await onPaid();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'INSUFFICIENT_COINS') {
        Alert.alert('Koin tidak cukup', `Butuh ${number(t.price)} koin untuk tiket ini.`, [
          { text: 'Nanti', style: 'cancel' },
          { text: 'Top up', onPress: () => router.push('/topup') },
        ]);
      } else {
        Alert.alert('Tiket gagal dibeli', errorMessage(e));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={s.root}>
      {photo ? <Image source={{ uri: photo }} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={50} /> : null}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(8,4,20,0.7)' }]} />
      <Pressable onPress={() => router.back()} hitSlop={12} style={[s.close, { top: insets.top + 10 }]}>
        <Ionicons name="close" size={24} color="#fff" />
      </Pressable>

      <View style={s.center}>
        <View style={s.lockRing}>
          <Ionicons name="lock-closed" size={30} color="#FDE68A" />
        </View>
        <Text style={s.title}>Room terkunci</Text>
        <Text style={s.sub} numberOfLines={2}>
          {detail.host.displayName} membuka room ini khusus untuk yang mengirim gift tiket.
        </Text>

        <View style={s.ticket}>
          <GiftIcon icon={t.icon} imageUrl={t.imageUrl} size={70} />
          <Text style={s.giftName}>{t.name}</Text>
          <View style={s.priceRow}>
            <Coin size={14} />
            <Text style={s.price}>{number(t.price)}</Text>
          </View>
        </View>

        <Pressable onPress={pay} disabled={busy} style={({ pressed }) => [{ opacity: busy ? 0.6 : pressed ? 0.85 : 1 }]}>
          <LinearGradient colors={gradients.brand} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.btn}>
            {busy ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.btnText}>Kirim {t.name} dan masuk</Text>}
          </LinearGradient>
        </Pressable>
        <Text style={s.balance}>
          Saldo kamu: {number(user?.coins ?? 0)} koin{!enough ? ' · kurang, top up dulu' : ''}
        </Text>
        {!enough ? (
          <Pressable onPress={() => router.push('/topup')}>
            <Text style={s.topup}>Top up koin ›</Text>
          </Pressable>
        ) : null}
        <Text style={s.note}>Tiket hanya berlaku untuk siaran ini dan tidak bisa dikembalikan.</Text>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  root: { ...StyleSheet.absoluteFillObject, zIndex: 100, backgroundColor: '#0B0714' },
  close: { position: 'absolute', right: 14, width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(0,0,0,0.4)', alignItems: 'center', justifyContent: 'center', zIndex: 2 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28, gap: 10 },
  lockRing: { width: 66, height: 66, borderRadius: 33, borderWidth: 1.5, borderColor: 'rgba(245,196,81,0.8)', backgroundColor: 'rgba(245,196,81,0.12)', alignItems: 'center', justifyContent: 'center' },
  title: { color: '#fff', fontSize: 17, fontWeight: '500' },
  sub: { color: 'rgba(255,255,255,0.75)', fontSize: 12.5, textAlign: 'center', lineHeight: 18 },
  ticket: { alignItems: 'center', gap: 4, marginVertical: 10, paddingVertical: 14, paddingHorizontal: 34, borderRadius: 20, borderWidth: 1, borderColor: 'rgba(245,196,81,0.5)', backgroundColor: 'rgba(255,255,255,0.06)' },
  giftName: { color: '#fff', fontSize: 14, fontWeight: '500' },
  priceRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  price: { color: '#FDE68A', fontSize: 14, fontWeight: '500' },
  btn: { height: 42, minWidth: 220, paddingHorizontal: 24, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  btnText: { color: '#fff', fontSize: 14, fontWeight: '500' },
  balance: { color: 'rgba(255,255,255,0.6)', fontSize: 11.5 },
  topup: { color: '#C4B5FD', fontSize: 12.5, fontWeight: '500' },
  note: { color: 'rgba(255,255,255,0.45)', fontSize: 10.5, marginTop: 6 },
});
