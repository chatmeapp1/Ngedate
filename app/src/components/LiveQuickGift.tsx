import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Text } from '@/components/I18nText';
import { GiftIcon } from '@/components/GiftIcon';
import { ApiError, api, errorMessage } from '@/lib/api';
import { compact } from '@/lib/format';
import { playGift } from '@/lib/giftFx';
import type { Gift } from '@/lib/types';

const IDLE_MS = 12000; // hilang bila tidak di-tap

/** Tombol bulat kecil untuk tap cepat: mengirim satu gift Lucky yang terakhir dipakai tiap tap (tanpa membuka panel). */
export function LiveQuickGift({ liveId, gift, bottom, onGone }: { liveId: number; gift: Gift; bottom: number; onGone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [taps, setTaps] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const arm = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(onGone, IDLE_MS);
  };
  useEffect(() => {
    arm();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gift.id]);

  const tap = async () => {
    if (busy) return;
    arm();
    setBusy(true);
    Haptics.selectionAsync().catch(() => {});
    try {
      const lr = await api.post<{ key: string }>(`/api/live/${liveId}/gift`, { giftId: gift.id, count: 1 });
      setTaps((n) => n + 1);
      playGift({
        messageId: `live${lr.key}`,
        giftId: gift.id,
        name: gift.name,
        icon: gift.icon,
        imageUrl: gift.imageUrl,
        videoUrl: gift.animationUrl,
        soundUrl: gift.soundUrl,
        blend: gift.animationBlend,
        count: 1,
        price: gift.price,
        category: gift.category,
      });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'INSUFFICIENT_COINS') {
        onGone();
        Alert.alert('Koin tidak cukup', 'Top up koin untuk lanjut mengirim.', [
          { text: 'Nanti', style: 'cancel' },
          { text: 'Top up', onPress: () => router.push('/topup') },
        ]);
      } else if (e instanceof ApiError && e.code === 'JACKPOT_LIMIT') {
        onGone();
        Alert.alert('Lucky Gift', errorMessage(e));
      } else {
        Alert.alert('Gift gagal dikirim', errorMessage(e));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={[s.wrap, { bottom }]} pointerEvents="box-none">
      <Pressable onPress={tap} style={({ pressed }) => [s.btn, pressed && { transform: [{ scale: 0.92 }] }]} hitSlop={8}>
        {busy ? <ActivityIndicator color="#fff" size="small" /> : <GiftIcon icon={gift.icon} imageUrl={gift.imageUrl} size={34} />}
        <Text style={s.price}>{compact(gift.price)}</Text>
      </Pressable>
      {taps > 0 ? <Text style={s.count}>x{taps}</Text> : null}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { position: 'absolute', right: 16, alignItems: 'center' },
  btn: { width: 66, height: 66, borderRadius: 33, backgroundColor: 'rgba(22,163,74,0.92)', borderWidth: 2, borderColor: 'rgba(255,255,255,0.85)', alignItems: 'center', justifyContent: 'center' },
  price: { color: '#fff', fontSize: 10, fontWeight: '700', marginTop: -2 },
  count: { color: '#fff', fontWeight: '800', fontSize: 13, marginTop: 3, textShadowColor: 'rgba(0,0,0,.6)', textShadowRadius: 3 },
});
