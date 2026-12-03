import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Animated, Pressable, StyleSheet, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Text } from '@/components/I18nText';
import { Coin } from '@/components/ui';
import { GiftIcon } from '@/components/GiftIcon';
import { ApiError, api, errorMessage } from '@/lib/api';
import { compact } from '@/lib/format';
import { playGift } from '@/lib/giftFx';
import { emitLuckyResult } from '@/lib/luckyFx';
import type { Gift, JackpotResult } from '@/lib/types';

const IDLE_MS = 12000; // hilang bila tidak di-tap
const SIZE = 66;
const DOTS = 28;
const RING = SIZE + 16;

/** Tombol bulat untuk tap cepat Lucky Gift: angka combo di atas, cincin titik yang berkurang (sisa waktu), total kemenangan beruntun di bawah. */
export function LiveQuickGift({ liveId, gift, step = 1, bottom, onGone }: { liveId: number; gift: Gift; /** jumlah per tap = jumlah yang dikirim dari panel (x1, x10, ...) */ step?: number; bottom: number; onGone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [taps, setTaps] = useState(step); // combo dimulai dari jumlah yang baru dikirim dari panel
  const [won, setWon] = useState(0);
  const [left, setLeft] = useState(1); // sisa waktu 0..1
  const lastTap = useRef(Date.now());
  const pop = useRef(new Animated.Value(1)).current;
  const goneRef = useRef(onGone);
  goneRef.current = onGone;

  // cincin berkurang tiap 200 ms; habis = tombol hilang
  useEffect(() => {
    lastTap.current = Date.now();
    const t = setInterval(() => {
      const f = 1 - (Date.now() - lastTap.current) / IDLE_MS;
      if (f <= 0) {
        clearInterval(t);
        goneRef.current();
      } else setLeft(f);
    }, 200);
    return () => clearInterval(t);
  }, [gift.id]);

  const tap = async () => {
    if (busy) return;
    lastTap.current = Date.now();
    setLeft(1);
    setBusy(true);
    Haptics.selectionAsync().catch(() => {});
    try {
      const lr = await api.post<{ key: string; jackpot?: JackpotResult | null }>(`/api/live/${liveId}/gift`, { giftId: gift.id, count: step });
      lastTap.current = Date.now();
      setTaps((n) => n + step);
      pop.setValue(1.7);
      Animated.spring(pop, { toValue: 1, friction: 4, tension: 220, useNativeDriver: true }).start();
      if (lr.jackpot) {
        setWon((w) => w + lr.jackpot!.winCoins);
        emitLuckyResult({ giftName: gift.name, price: gift.price, count: step, win: lr.jackpot.winCoins, hits: lr.jackpot.hits, best: lr.jackpot.bestMult });
      }
      playGift({
        messageId: `live${lr.key}`,
        giftId: gift.id,
        name: gift.name,
        icon: gift.icon,
        imageUrl: gift.imageUrl,
        videoUrl: gift.animationUrl,
        soundUrl: gift.soundUrl,
        blend: gift.animationBlend,
        dim: true,
        dimAlpha: 0.6,
        count: step,
        price: gift.price,
        category: gift.category,
        bannerOnly: true,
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

  const visible = Math.ceil(DOTS * left);
  return (
    <View style={[s.wrap, { bottom }]} pointerEvents="box-none">
      {taps > 0 ? <Animated.Text style={[s.count, { transform: [{ scale: pop }] }]}>x{taps}</Animated.Text> : null}
      <View style={s.ringBox}>
        {Array.from({ length: DOTS }, (_, i) => {
          const a = (i / DOTS) * 2 * Math.PI - Math.PI / 2;
          const r = RING / 2 - 3;
          return <View key={i} style={[s.dot, { left: RING / 2 + r * Math.cos(a) - 2.5, top: RING / 2 + r * Math.sin(a) - 2.5, opacity: i < visible ? 1 : 0.15 }]} />;
        })}
        <Pressable onPress={tap} style={({ pressed }) => [s.btn, pressed && { transform: [{ scale: 0.92 }] }]} hitSlop={8}>
          {busy ? <ActivityIndicator color="#fff" size="small" /> : <GiftIcon icon={gift.icon} imageUrl={gift.imageUrl} size={34} />}
        </Pressable>
      </View>
      <View style={s.priceRow}>
        <Coin size={12} />
        <Text style={s.price}>{won > 0 ? `+${compact(won)}` : compact(gift.price)}</Text>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { position: 'absolute', right: 8, alignItems: 'center' },
  ringBox: { width: RING, height: RING, alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', width: 5, height: 5, borderRadius: 3, backgroundColor: '#FDE047' },
  btn: { width: SIZE, height: SIZE, borderRadius: SIZE / 2, backgroundColor: 'rgba(22,163,74,0.92)', borderWidth: 2, borderColor: 'rgba(255,255,255,0.85)', alignItems: 'center', justifyContent: 'center' },
  count: { color: '#FDE047', fontWeight: '900', fontSize: 20, marginBottom: 2, textShadowColor: 'rgba(0,0,0,.6)', textShadowRadius: 3 },
  priceRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2, backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 10, paddingHorizontal: 7, paddingVertical: 2 },
  price: { color: '#fff', fontSize: 11, fontWeight: '800' },
});
