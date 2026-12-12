import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Animated, Pressable, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Text } from '@/components/I18nText';
import { Coin } from '@/components/ui';
import { GiftIcon } from '@/components/GiftIcon';
import { useAuth } from '@/context/auth';
import { ApiError, api, errorMessage } from '@/lib/api';
import { compact } from '@/lib/format';
import { playGift } from '@/lib/giftFx';
import { emitLuckyResult } from '@/lib/luckyFx';
import type { Gift, JackpotResult } from '@/lib/types';

const IDLE_MS = 12000; // hilang bila tidak di-tap
const SIZE = 54;
const SEG = 120; // ruas kecil yang menyatu jadi busur halus
const RING = SIZE + 14;
const SEG_W = 3.2;
const SEG_H = 5;
// warna busur: emas -> oranye di sepanjang lingkaran
const segColor = (i: number) => {
  const t = i / SEG;
  const r = 253, g = Math.round(224 - 70 * t), b = Math.round(71 - 30 * t);
  return `rgb(${r},${g},${b})`;
};

/** Tombol bulat untuk tap cepat Lucky Gift: angka combo di atas, cincin titik yang berkurang (sisa waktu), total kemenangan beruntun di bawah. */
export function LiveQuickGift({ liveId, gift, step = 1, bottom, onGone }: { liveId: number; gift: Gift; /** jumlah per tap = jumlah yang dikirim dari panel (x1, x10, ...) */ step?: number; bottom: number; onGone: () => void }) {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(false); // tekan lama = tap otomatis, tekan lagi = berhenti
  const busyRef = useRef(false);
  const [taps, setTaps] = useState(step); // combo dimulai dari jumlah yang baru dikirim dari panel
  const [won, setWon] = useState(0);
  const [left, setLeft] = useState(1); // sisa waktu 0..1
  const lastTap = useRef(Date.now());
  const pop = useRef(new Animated.Value(1)).current;
  const goneRef = useRef(onGone);
  goneRef.current = onGone;

  // busur berkurang halus (tiap 80 ms); habis = tombol hilang
  useEffect(() => {
    lastTap.current = Date.now();
    const t = setInterval(() => {
      const f = 1 - (Date.now() - lastTap.current) / IDLE_MS;
      if (f <= 0) {
        clearInterval(t);
        goneRef.current();
      } else setLeft(f);
    }, 80);
    return () => clearInterval(t);
  }, [gift.id]);

  /** Kirim satu tap. Mengembalikan true bila berhasil (dipakai mode otomatis untuk lanjut/berhenti). */
  const tap = async (): Promise<boolean> => {
    if (busyRef.current) return true; // masih memproses tap sebelumnya
    busyRef.current = true;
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
        alphaUrl: gift.animationAlphaUrl,
        alphaLayout: gift.animationAlphaLayout,
        dim: true,
        dimAlpha: 0.6,
        count: step,
        price: gift.price,
        category: gift.category,
        bannerOnly: true,
      });
      return true;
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
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const tapRef = useRef(tap);
  tapRef.current = tap;

  // Mode otomatis: kirim tap berulang sampai ditekan lagi, koin habis, batas Lucky tercapai, atau terjadi error
  useEffect(() => {
    if (!auto) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      if (stop) return;
      const ok = await tapRef.current();
      if (stop) return;
      if (!ok) {
        setAuto(false);
        return;
      }
      timer = setTimeout(run, 320);
    };
    run();
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
    };
  }, [auto]);

  const filled = SEG * left; // ruas penuh + satu ruas pecahan di ujung supaya berkurangnya mulus
  return (
    <View style={[s.wrap, { bottom }]} pointerEvents="box-none">
      {auto ? <Text style={s.autoPill}>AUTO · tekan untuk berhenti</Text> : null}
      {taps > 0 ? <Animated.Text style={[s.count, { transform: [{ scale: pop }] }]}>x{taps}</Animated.Text> : null}
      {won > 0 ? <Text style={s.won}>Menang +{compact(won)}</Text> : null}
      <View style={s.ringBox}>
        {Array.from({ length: SEG }, (_, i) => {
          const a = (i / SEG) * 360;
          const rad = (a - 90) * (Math.PI / 180);
          const r = RING / 2 - SEG_H / 2 - 1;
          const on = i + 1 <= filled ? 1 : i < filled ? filled - i : 0;
          return (
            <View
              key={i}
              style={[s.seg, { left: RING / 2 + r * Math.cos(rad) - SEG_W / 2, top: RING / 2 + r * Math.sin(rad) - SEG_H / 2, backgroundColor: on > 0 ? segColor(i) : 'rgba(255,255,255,0.14)', opacity: on > 0 ? 0.35 + 0.65 * on : 1, transform: [{ rotate: `${a}deg` }] }]}
            />
          );
        })}
        <Pressable
          onPress={() => (auto ? setAuto(false) : tap())}
          onLongPress={() => {
            if (auto) return;
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
            setAuto(true);
          }}
          delayLongPress={450}
          style={({ pressed }) => [s.btnWrap, pressed && { transform: [{ scale: 0.93 }] }]} hitSlop={8}>
          <LinearGradient colors={['#34D399', '#16A34A', '#0F7A38']} start={{ x: 0.2, y: 0 }} end={{ x: 0.8, y: 1 }} style={s.btn}>
            <View style={s.gloss} pointerEvents="none" />
            {busy ? <ActivityIndicator color="#fff" size="small" /> : <GiftIcon icon={gift.icon} imageUrl={gift.imageUrl} size={28} />}
          </LinearGradient>
        </Pressable>
      </View>
      <View style={s.priceRow}>
        <Coin size={12} />
        <Text style={s.price}>{compact(user?.coins ?? 0)}</Text>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { position: 'absolute', right: 8, alignItems: 'center' },
  ringBox: { width: RING, height: RING, alignItems: 'center', justifyContent: 'center' },
  seg: { position: 'absolute', width: SEG_W, height: SEG_H, borderRadius: 1.3 },
  btnWrap: { width: SIZE, height: SIZE, borderRadius: SIZE / 2, shadowColor: '#22C55E', shadowOpacity: 0.55, shadowRadius: 8, shadowOffset: { width: 0, height: 0 }, elevation: 6 },
  btn: { width: SIZE, height: SIZE, borderRadius: SIZE / 2, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.7)', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  gloss: { position: 'absolute', top: 2, left: SIZE * 0.14, width: SIZE * 0.72, height: SIZE * 0.34, borderRadius: SIZE * 0.2, backgroundColor: 'rgba(255,255,255,0.2)' },
  autoPill: { color: '#1a1200', backgroundColor: '#FDE047', fontWeight: '900', fontSize: 9, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 1, marginBottom: 3, overflow: 'hidden' },
  won: { color: '#86EFAC', fontWeight: '800', fontSize: 10, marginBottom: 2, textShadowColor: 'rgba(0,0,0,.6)', textShadowRadius: 3 },
  count: { color: '#FDE047', fontWeight: '900', fontSize: 18, marginBottom: 2, textShadowColor: 'rgba(0,0,0,.6)', textShadowRadius: 3 },
  priceRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2, backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 10, paddingHorizontal: 7, paddingVertical: 2 },
  price: { color: '#fff', fontSize: 11, fontWeight: '800' },
});
