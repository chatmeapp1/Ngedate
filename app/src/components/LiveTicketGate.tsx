import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';
import { GiftIcon } from '@/components/GiftIcon';
import { Text } from '@/components/I18nText';
import { Coin } from '@/components/ui';
import { useAuth } from '@/context/auth';
import { ApiError, api, errorMessage } from '@/lib/api';
import { number } from '@/lib/format';
import type { LiveDetail } from '@/lib/types';

/**
 * Room tiket yang belum dibayar: kartu kecil di tengah layar. Video host tetap terlihat buram di belakang, obrolan dan
 * penonton tetap terlihat. Ketuk gift tiket = langsung kirim gift dan masuk.
 */
export function LiveTicketGate({ detail, onPaid }: { detail: LiveDetail; onPaid: () => Promise<void> | void }) {
  const { user, refreshMe } = useAuth();
  const [busy, setBusy] = useState(false);
  const t = detail.ticket;
  if (!t) return null;
  const enough = (user?.coins ?? 0) >= t.price;

  const pay = async () => {
    if (busy) return;
    if (!enough) {
      router.push('/topup');
      return;
    }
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
    <View pointerEvents="box-none" style={s.root}>
      <View style={s.card}>
        <View style={s.head}>
          <Ionicons name="lock-closed" size={13} color="#FDE68A" />
          <Text style={s.title}>Room terkunci</Text>
        </View>
        <Pressable onPress={pay} disabled={busy} style={({ pressed }) => [s.ticket, { opacity: pressed ? 0.8 : 1 }]}>
          <GiftIcon icon={t.icon} imageUrl={t.imageUrl} size={58} />
          <Text style={s.giftName} numberOfLines={1}>{t.name}</Text>
          <View style={s.priceRow}>
            <Coin size={13} />
            <Text style={s.price}>{number(t.price)}</Text>
          </View>
          {busy ? (
            <View style={s.busy}>
              <ActivityIndicator color="#fff" />
            </View>
          ) : null}
        </Pressable>
        <Text style={s.balance}>
          Saldo {number(user?.coins ?? 0)} koin
          {!enough ? <Text style={s.topup}> · Top up ›</Text> : null}
        </Text>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  root: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', zIndex: 50 },
  card: { alignItems: 'center', gap: 8, paddingVertical: 14, paddingHorizontal: 18, borderRadius: 22, backgroundColor: 'rgba(12,8,24,0.55)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  title: { color: '#fff', fontSize: 13, fontWeight: '500' },
  ticket: { alignItems: 'center', gap: 3, paddingVertical: 10, paddingHorizontal: 24, borderRadius: 16, borderWidth: 1, borderColor: 'rgba(245,196,81,0.55)', backgroundColor: 'rgba(255,255,255,0.07)', minWidth: 120 },
  giftName: { color: '#fff', fontSize: 13, fontWeight: '500', maxWidth: 140 },
  priceRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  price: { color: '#FDE68A', fontSize: 13, fontWeight: '500' },
  busy: { ...StyleSheet.absoluteFillObject, borderRadius: 16, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' },
  balance: { color: 'rgba(255,255,255,0.65)', fontSize: 11 },
  topup: { color: '#C4B5FD', fontSize: 11, fontWeight: '500' },
});
