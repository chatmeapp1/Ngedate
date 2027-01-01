import { Ionicons } from '@expo/vector-icons';
import { giftVideosFor, prefetchGiftVideos } from '@/lib/giftCache';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Animated, Easing, Image, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GiftIcon } from '@/components/GiftIcon';
import { Coin, Diamond } from '@/components/ui';
import { useAuth } from '@/context/auth';
import { ApiError, api, errorMessage } from '@/lib/api';
import { compact, number } from '@/lib/format';
import { IS_PLAY } from '@/lib/store';
import { emitLuckyResult, playBoxResults, playBoxReveal } from '@/lib/luckyFx';
import { LUXURY_PRICE, playGift, playWaUnlocked } from '@/lib/giftFx';
import { gradients, radius } from '@/lib/theme';
import type { Gift, JackpotResult, LuckyConfig, Message, SendGiftResult, WhatsappStatus } from '@/lib/types';

const COMBOS = [1, 3, 9, 99, 199, 999]; // Lucky Gift: combo tap
let cache: Gift[] | null = null;

/** Ikon gift yang melayang pelan (animasi hidup); gift terpilih sedikit membesar. */
function FloatIcon({ seed, active, children }: { seed: number; active: boolean; children: React.ReactNode }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 1, duration: 1000 + (seed % 5) * 170, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(v, { toValue: 0, duration: 1000 + (seed % 5) * 170, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ])
    );
    const t = setTimeout(() => loop.start(), (seed % 7) * 130);
    return () => {
      clearTimeout(t);
      loop.stop();
    };
  }, [v, seed]);
  return (
    <Animated.View style={{ transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [1.5, -2.5] }) }, { scale: Animated.multiply(v.interpolate({ inputRange: [0, 1], outputRange: [1, 1.06] }), active ? 1.14 : 1) }] }}>
      {children}
    </Animated.View>
  );
}

/** Tombol kirim yang menempel di bawah kotak gift terpilih. */
function CellSend({ label, onPress, loading, disabled }: { label: string; onPress: () => void; loading?: boolean; disabled?: boolean }) {
  const off = disabled || loading;
  return (
    <Pressable onPress={onPress} disabled={off} hitSlop={4} style={({ pressed }) => [s.cellSend, { opacity: off ? 0.55 : pressed ? 0.85 : 1 }]}>
      <LinearGradient colors={['#FF5FA8', '#EC4899']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.cellSendIn}>
        {loading ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.cellSendText} numberOfLines={1}>{label}</Text>}
      </LinearGradient>
    </Pressable>
  );
}

const COMBO_MS = 3000; // jeda tanpa ketukan sebelum kotak combo dikirim
const MAX_COMBO = 99;

/** Tombol COMBO Lucky Box: tiap ketukan menambah jumlah kotak; angka kecil di tengah tombol, cincin menghitung mundur. */
function ComboBtn({ count, onTap }: { count: number; onTap: () => void }) {
  const pop = useRef(new Animated.Value(1)).current;
  const ring = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    pop.setValue(1.18);
    Animated.spring(pop, { toValue: 1, friction: 4, tension: 220, useNativeDriver: true }).start();
    ring.setValue(1);
    const t = Animated.timing(ring, { toValue: 0, duration: COMBO_MS, easing: Easing.linear, useNativeDriver: true });
    t.start();
    return () => t.stop();
  }, [count, pop, ring]);
  return (
    <Pressable onPress={onTap} hitSlop={10} style={s.comboWrap}>
      <Animated.View style={[s.comboRing, { opacity: ring, transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [1, 1.16] }) }] }]} />
      <Animated.View style={{ transform: [{ scale: pop }] }}>
        <LinearGradient colors={['#FF9BC8', '#F0479A', '#C026D3']} start={{ x: 0.2, y: 0 }} end={{ x: 0.8, y: 1 }} style={s.combo}>
          <Text style={s.comboCount}>x{count}</Text>
          <Text style={s.comboText}>COMBO</Text>
        </LinearGradient>
      </Animated.View>
    </Pressable>
  );
}

const isLuxury = (g: Gift) => g.category === 'luxury' || g.price >= LUXURY_PRICE;

/**
 * Panel kirim gift (bottom sheet).
 * getConversationId: id percakapan (dibuat dulu jika dibuka dari profil host).
 */
export function GiftSheet({
  visible,
  onClose,
  getConversationId,
  liveId,
  hostName,
  onSent,
  asHost,
  viewOnly,
  preselect,
  onQuickGift,
}: {
  visible: boolean;
  onClose: () => void;
  getConversationId?: () => Promise<number>;
  /** gift untuk siaran live (bukan percakapan) */
  liveId?: number;
  hostName?: string;
  onSent?: (r: SendGiftResult, conversationId: number) => void;
  /** hanya melihat daftar gift dan diamond yang diterima host (tanpa kirim/minta), dipakai di layar live host */
  viewOnly?: boolean;
  /** host: memilih gift untuk DIMINTA dari pengguna (gratis, tanpa potongan saldo) */
  asHost?: boolean;
  /** live: setelah mengirim gift Lucky, tampilkan tombol tap cepat untuk gift ini */
  onQuickGift?: (gift: Gift, count: number) => void;
  /** pengguna menanggapi permintaan host: gift ini langsung terpilih & tercatat sebagai pemenuhan permintaan */
  preselect?: { giftId: number; requestId: number } | null;
}) {
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const [gifts, setGifts] = useState<Gift[] | null>(cache);
  const [tab, setTab] = useState<'normal' | 'luxury' | 'lucky'>('normal');
  const [box, setBox] = useState(false);
  const [odds, setOdds] = useState(false);
  const [lucky, setLucky] = useState<LuckyConfig | null>(null);
  const [prize, setPrize] = useState<Gift | null>(null);
  const [selected, setSelected] = useState<Gift | null>(null);
  const [count, setCount] = useState(1);
  const [sending, setSending] = useState(false);
  const [combo, setCombo] = useState(0); // Lucky Box: jumlah kotak yang sedang dikumpulkan lewat ketukan combo
  const comboRef = useRef(0);
  const comboTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (comboTimer.current) clearTimeout(comboTimer.current); }, []);

  useEffect(() => {
    if (!visible) return;
    api
      .get<Gift[]>('/api/gifts')
      .then((g) => {
        cache = g;
        setGifts(g);
        prefetchGiftVideos(giftVideosFor(g));
      })
      .catch(() => {});
  }, [visible]);

  const loadLucky = () => api.get<LuckyConfig>('/api/lucky').then(setLucky).catch(() => {});
  useEffect(() => {
    if (visible && !asHost && !viewOnly) loadLucky();
    if (!visible) {
      setPrize(null);
      setBox(false);
      setOdds(false);
      if (comboTimer.current) clearTimeout(comboTimer.current);
      comboRef.current = 0;
      setCombo(0);
    }
  }, [visible, asHost, viewOnly]);

  useEffect(() => {
    if (!visible || !preselect || !gifts) return;
    const g = gifts.find((x) => x.id === preselect.giftId);
    if (g) {
      setTab(isLuxury(g) ? 'luxury' : 'normal');
      setSelected(g);
      prefetchGiftVideos(giftVideosFor([g]), true);
      setCount(1);
    }
  }, [visible, preselect, gifts]);

  // Lucky (kotak + gift jackpot) hanya di live dan punya tab sendiri; tab Populer/Mewah tidak memuatnya
  // Daftar Gift host (viewOnly): tab Lucky ikut tampil supaya host tahu gift Lucky & diamond yang diterima (tanpa Lucky Box)
  const hasJackpot = (gifts ?? []).some((g) => g.jackpot);
  // Versi Play Store: Lucky Gift/Lucky Box (hadiah acak berbayar) tidak ditampilkan
  const luckyTab = IS_PLAY ? false : viewOnly ? hasJackpot : !asHost && liveId != null && (!!lucky?.enabled || hasJackpot);
  const list = (gifts ?? []).filter((g) => (tab === 'lucky' ? !!g.jackpot && luckyTab : !g.jackpot && (tab === 'luxury') === isLuxury(g)));
  const showBox = luckyTab && !viewOnly && !!lucky?.enabled && tab === 'lucky';
  const coins = user?.coins ?? 0;
  const total = selected ? selected.price * count : 0;
  const enough = coins >= total;

  const request = async () => {
    if (!selected || sending) return;
    setSending(true);
    try {
      const convId = await getConversationId!();
      const r = await api.post<{ message: Message }>(`/api/conversations/${convId}/gift-requests`, { giftId: selected.id });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onClose();
      setSelected(null);
      onSent?.({ message: r.message, systemMessage: null, giftTotal: 0, waUnlocked: false }, convId);
    } catch (e) {
      Alert.alert('Permintaan gagal dikirim', errorMessage(e));
    } finally {
      setSending(false);
    }
  };

  // Batas combo: saldo, sisa bukaan hari ini, dan maksimal 99 kotak
  const comboCap = lucky ? Math.max(1, Math.min(MAX_COMBO, Math.floor(coins / Math.max(1, lucky.price)), lucky.remainingToday ?? MAX_COMBO)) : 1;
  const armCombo = () => {
    if (comboTimer.current) clearTimeout(comboTimer.current);
    comboTimer.current = setTimeout(() => {
      const n = comboRef.current;
      comboRef.current = 0;
      setCombo(0);
      if (n > 0) openBox(n);
    }, COMBO_MS);
  };
  const startCombo = () => {
    if (!lucky || sending) return;
    if (coins < lucky.price) return openBox(1); // tampilkan pesan koin kurang
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    comboRef.current = 1;
    setCombo(1);
    armCombo();
  };
  // Kirim sekarang tanpa menunggu hitung mundur combo
  const flushCombo = () => {
    if (comboTimer.current) clearTimeout(comboTimer.current);
    const n = comboRef.current;
    comboRef.current = 0;
    setCombo(0);
    if (n > 0) openBox(n);
  };
  const tapCombo = () => {
    if (comboRef.current >= comboCap) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      armCombo();
      return;
    }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    comboRef.current += 1;
    setCombo(comboRef.current);
    armCombo();
  };

  const openBox = async (n = 1) => {
    if (!lucky || sending) return;
    if (coins < lucky.price) {
      Alert.alert('Koin tidak cukup', `Butuh ${number(lucky.price)} koin, saldo kamu ${number(coins)}.`, [
        { text: 'Nanti', style: 'cancel' },
        { text: 'Top up', onPress: () => (onClose(), router.push('/topup')) },
      ]);
      return;
    }
    setSending(true);
    try {
      let convId = 0;
      let key: string | number;
      let prizeId: number;
      if (liveId != null && n > 1) {
        const lr = await api.post<{ opened: number; requested: number; stopped: { message: string } | null; prizes: { giftId: number; key: string }[] }>(`/api/live/${liveId}/lucky`, { count: n });
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        const find = (id: number) => ((gifts ?? []).find((x) => x.id === id) ?? lucky.gifts.find((x) => x.id === id)) as Gift | undefined;
        const groups = new Map<number, { g: Gift; count: number; key: string }>();
        for (const p of lr.prizes) {
          const g = find(p.giftId);
          if (!g) continue;
          const cur = groups.get(p.giftId);
          if (cur) cur.count += 1;
          else groups.set(p.giftId, { g, count: 1, key: p.key });
        }
        const list = [...groups.values()].sort((a, b) => b.g.price - a.g.price);
        onClose();
        playBoxResults({
          boxes: lr.opened,
          items: list.map(({ g, count }) => ({ name: g.name, icon: g.icon, imageUrl: g.imageUrl, count })),
          // setelah daftar hilang: gift yang punya animasi diputar (sekali per jenis gift, dengan jumlahnya)
          then: () =>
            list
              .filter(({ g }) => g.animationUrl || g.animationAlphaUrl || isLuxury(g))
              .forEach(({ g, count, key: k }) =>
                playGift({
                  messageId: `live${k}`,
                  giftId: g.id,
                  name: g.name,
                  icon: g.icon,
                  imageUrl: g.imageUrl,
                  videoUrl: g.animationUrl,
                  soundUrl: g.soundUrl,
                  blend: g.animationBlend,
                  alphaUrl: g.animationAlphaUrl,
                  alphaLayout: g.animationAlphaLayout,
                  dim: true,
                  dimAlpha: 0.6,
                  count,
                  price: g.price,
                  category: g.category ?? 'normal',
                })
              ),
        });
        if (lr.stopped) Alert.alert('Lucky Box', `${lr.opened} dari ${lr.requested} kotak terbuka. ${lr.stopped.message}`);
        loadLucky();
        return;
      }
      if (liveId != null) {
        const lr = await api.post<{ key: string; prizeGiftId: number }>(`/api/live/${liveId}/lucky`, {});
        key = `live${lr.key}`;
        prizeId = lr.prizeGiftId;
      } else {
        convId = await getConversationId!();
        const r = await api.post<SendGiftResult & { prizeGiftId: number }>(`/api/conversations/${convId}/lucky`, {});
        key = r.message.id;
        prizeId = r.prizeGiftId;
        if (r.waUnlocked) {
          const wa = await api.get<WhatsappStatus>(`/api/conversations/${convId}/whatsapp`).catch(() => null);
          playWaUnlocked(convId, hostName, wa?.link);
        }
        onSent?.(r, convId);
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      const g = (gifts ?? []).find((x) => x.id === prizeId) ?? lucky.gifts.find((x) => x.id === prizeId);
      if (g) {
        // tutup panel, tampilkan animasi kotak terbuka, baru munculkan gift hasil undian
        onClose();
        playBoxReveal({
          name: g.name,
          icon: g.icon,
          imageUrl: g.imageUrl,
          then: () =>
            playGift({
              messageId: key,
              giftId: g.id,
              name: g.name,
              icon: g.icon,
              imageUrl: g.imageUrl,
              videoUrl: (g as Gift).animationUrl,
              soundUrl: (g as Gift).soundUrl,
              blend: (g as Gift).animationBlend,
              alphaUrl: (g as Gift).animationAlphaUrl,
              alphaLayout: (g as Gift).animationAlphaLayout,
              dim: true,
              dimAlpha: liveId != null ? 0.6 : undefined,
              count: 1,
              price: g.price,
              category: (g as Gift).category ?? 'normal',
              // gambar hadiah sudah ditampilkan oleh animasi kotak: gift biasa cukup banner, gift mewah/ber-video tetap memutar efeknya
              bannerOnly: !((g as Gift).animationUrl || isLuxury(g as Gift)),
            }),
        });
      }
      loadLucky();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'INSUFFICIENT_COINS') {
        Alert.alert('Koin tidak cukup', 'Top up koin untuk membuka Lucky Box.', [
          { text: 'Nanti', style: 'cancel' },
          { text: 'Top up', onPress: () => (onClose(), router.push('/topup')) },
        ]);
      } else {
        Alert.alert('Lucky Box', errorMessage(e));
        loadLucky();
      }
    } finally {
      setSending(false);
    }
  };

  const send = async () => {
    if (!selected || sending) return;
    if (!enough) {
      Alert.alert('Koin tidak cukup', `Butuh ${number(total)} koin, saldo kamu ${number(coins)}.`, [
        { text: 'Nanti', style: 'cancel' },
        { text: 'Top up', onPress: () => (onClose(), router.push('/topup')) },
      ]);
      return;
    }
    setSending(true);
    try {
      if (liveId != null) {
        const lr = await api.post<{ key: string; hostIncome: number; jackpot?: JackpotResult | null }>(`/api/live/${liveId}/gift`, { giftId: selected.id, count });
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        onClose();
        if (selected.jackpot) {
          onQuickGift?.(selected, count);
          if (lr.jackpot) emitLuckyResult({ giftName: selected.name, price: selected.price, count, win: lr.jackpot.winCoins, hits: lr.jackpot.hits, best: lr.jackpot.bestMult });
        }
        playGift({
          messageId: `live${lr.key}`,
          giftId: selected.id,
          name: selected.name,
          icon: selected.icon,
          imageUrl: selected.imageUrl,
          videoUrl: selected.animationUrl,
          soundUrl: selected.soundUrl,
          blend: selected.animationBlend,
          alphaUrl: selected.animationAlphaUrl,
          alphaLayout: selected.animationAlphaLayout,
          dim: true,
          dimAlpha: liveId != null ? 0.6 : undefined,
          count,
          price: selected.price,
          category: selected.category,
          bannerOnly: !!selected.jackpot,
        });
        return;
      }
      const convId = await getConversationId!();
      const r = await api.post<SendGiftResult>(`/api/conversations/${convId}/gifts`, { giftId: selected.id, count, ...(preselect && preselect.giftId === selected.id ? { requestId: preselect.requestId } : {}) });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onClose();
      playGift({
        messageId: r.message.id,
        giftId: selected.id,
        name: selected.name,
        icon: selected.icon,
        imageUrl: selected.imageUrl,
        videoUrl: selected.animationUrl,
        soundUrl: selected.soundUrl,
        blend: selected.animationBlend,
        alphaUrl: selected.animationAlphaUrl,
        alphaLayout: selected.animationAlphaLayout,
        dim: true,
        dimAlpha: liveId != null ? 0.6 : undefined,
        count,
        price: selected.price,
        category: selected.category,
      });
      if (r.waUnlocked) {
        const wa = await api.get<WhatsappStatus>(`/api/conversations/${convId}/whatsapp`).catch(() => null);
        playWaUnlocked(convId, hostName, wa?.link);
      }
      onSent?.(r, convId);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'INSUFFICIENT_COINS') {
        Alert.alert('Koin tidak cukup', 'Top up koin untuk mengirim gift ini.', [
          { text: 'Nanti', style: 'cancel' },
          { text: 'Top up', onPress: () => (onClose(), router.push('/topup')) },
        ]);
      } else if (e instanceof ApiError && e.code === 'VIP_REQUIRED') {
        Alert.alert('Gift khusus VIP', errorMessage(e), [
          { text: 'Nanti', style: 'cancel' },
          { text: 'Lihat VIP', onPress: () => (onClose(), router.push('/vip')) },
        ]);
      } else {
        Alert.alert('Gift gagal dikirim', errorMessage(e));
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={s.backdrop} onPress={onClose} />
      <LinearGradient colors={['#34196A', '#1C0F3A', '#0F081F']} start={{ x: 0.2, y: 0 }} end={{ x: 0.8, y: 1 }} style={[s.sheet, { paddingBottom: insets.bottom + 10 }]}>
        <View style={s.handle} />
        <View style={s.header}>
          <Text style={s.title}>{viewOnly ? 'Daftar Gift' : asHost ? 'Minta Gift' : 'Kirim Gift'}{hostName && !viewOnly ? `${asHost ? ' dari' : ' ke'} ${hostName}` : ''}</Text>
          <Pressable onPress={onClose} hitSlop={10} style={s.closeBtn}>
            <Ionicons name="close" size={16} color="rgba(255,255,255,0.8)" />
          </Pressable>
        </View>

        <View style={s.tabs}>
          {(
            [
              ['normal', 'Populer'],
              ...(luckyTab ? ([['lucky', '🍀 Lucky']] as const) : []),
              ['luxury', '✨ Mewah'],
            ] as const
          ).map(([k, label]) => (
            <Pressable
              key={k}
              onPress={() => {
                setTab(k);
                setSelected(null);
                setBox(false);
                setOdds(false);
              }} style={[s.tab, tab === k && s.tabOn]}>
              <Text style={[s.tabText, tab === k && s.tabTextOn]}>{label}</Text>
            </Pressable>
          ))}
        </View>

        {box && odds && lucky ? (
          <View>
            <View style={s.luckyHead}>
              <Image source={require('../../assets/lucky-box.png')} style={s.luckyHeadImg} resizeMode="contain" />
              <View style={{ flex: 1 }}>
                <Text style={s.luckyTitle}>{prize ? `Dapat ${prize.name}!` : 'Lucky Box'}</Text>
                <Text style={s.hint}>Satu gift acak terkirim ke host.{lucky.remainingToday != null ? ` Sisa hari ini: ${number(lucky.remainingToday)}x` : ''}</Text>
              </View>
              <Pressable onPress={() => setOdds(false)} hitSlop={8}>
                <Text style={s.topup}>Kembali</Text>
              </Pressable>
            </View>
            <ScrollView style={{ maxHeight: 120 }} contentContainerStyle={{ gap: 6 }}>
              {lucky.gifts.map((g) => (
                <View key={g.id} style={s.oddsRow}>
                  <GiftIcon icon={g.icon} imageUrl={g.imageUrl} size={26} />
                  <Text style={s.name} numberOfLines={1}>{g.name}</Text>
                  <Coin size={11} />
                  <Text style={s.price}>{compact(g.price)}</Text>
                  <Text style={s.chance}>{g.chancePercent < 0.01 ? '<0.01' : String(g.chancePercent)}%</Text>
                </View>
              ))}
            </ScrollView>
            <Text style={[s.hint, { marginTop: 6 }]}>Hasil diundi acak oleh server. Peluang tiap gift ditampilkan di atas.</Text>
          </View>
        ) : !gifts ? (
          <ActivityIndicator color="#C4B5FD" style={{ marginVertical: 60 }} />
        ) : (
          <ScrollView style={{ height: 208 }} contentContainerStyle={s.grid}>
            {showBox && lucky ? (
              <View style={s.boxWrap}>
              <Pressable
                testID="gift-lucky"
                onPress={() => {
                  setBox(true);
                  setSelected(null);
                  setPrize(null);
                  Haptics.selectionAsync().catch(() => {});
                }}
                style={[s.cell, s.cellFull, box && s.cellOn]}
              >
                <FloatIcon seed={3} active={box}>
                  <Image source={require('../../assets/lucky-box.png')} style={s.luckyCellImg} resizeMode="contain" />
                </FloatIcon>
                <Text style={s.name} numberOfLines={1}>Lucky Box</Text>
                <View style={s.priceRow}>
                  <Coin size={11} />
                  <Text style={s.price}>{compact(lucky.price)}</Text>
                </View>
                {box ? (
                  <CellSend
                    onPress={combo > 0 ? flushCombo : liveId != null ? startCombo : () => openBox(1)}
                    loading={sending}
                    disabled={combo === 0 && lucky.remainingToday != null && lucky.remainingToday <= 0}
                    label={combo > 0 ? `Kirim x${combo}` : lucky.remainingToday != null && lucky.remainingToday <= 0 ? 'Habis' : 'Kirim'}
                  />
                ) : null}
              </Pressable>
              {/* Tombol COMBO muncul tepat di atas ikon Lucky Box selama combo berjalan */}
              {box && combo > 0 ? (
                <View style={s.comboOnBox} pointerEvents="box-none">
                  <ComboBtn count={combo} onTap={tapCombo} />
                </View>
              ) : null}
              </View>
            ) : null}
            {list.map((g) => {
              const on = !box && selected?.id === g.id;
              return (
                <Pressable
                  key={g.id}
                  testID={`gift-${g.id}`}
                  onPress={() => {
                    if (viewOnly) return;
                    setBox(false);
                    setSelected(g);
                    prefetchGiftVideos(giftVideosFor([g]), true);
                    if (g.jackpot && !COMBOS.includes(count)) setCount(1);
                    if (!g.jackpot) setCount(1); // gift biasa selalu satu per kiriman
                    Haptics.selectionAsync().catch(() => {});
                  }}
                  style={[s.cell, on && s.cellOn]}
                >
                  {g.hostMultiplier === 2 ? <Image source={require('../../assets/gift-x2.png')} style={s.tagX2} resizeMode="contain" /> : null}
                  {g.vipMin ? <Image source={require('../../assets/gift-vip.png')} style={s.tagVip} resizeMode="contain" /> : g.jackpot ? <Text style={s.luckyTag}>LUCKY</Text> : isLuxury(g) ? <Text style={s.lux}>MEWAH</Text> : null}
                  <FloatIcon seed={Number(g.id)} active={on}>
                    <GiftIcon icon={g.icon} imageUrl={g.imageUrl} size={34} />
                  </FloatIcon>
                  <Text style={s.name} numberOfLines={1}>
                    {g.name}
                  </Text>
                  <View style={s.priceRow}>
                    {asHost ? <Diamond size={11} /> : <Coin size={11} />}
                    <Text style={s.price}>{compact(asHost ? g.hostIncome ?? 0 : g.price)}</Text>
                  </View>
                  {on && !viewOnly ? <CellSend onPress={asHost ? request : send} loading={sending} label={asHost ? 'Minta' : count > 1 ? `Kirim x${count}` : 'Kirim'} /> : null}
                </Pressable>
              );
            })}
            {!list.length ? <Text style={s.empty}>Belum ada gift di kategori ini</Text> : null}
          </ScrollView>
        )}

        {box && !odds && lucky ? (
          <Pressable onPress={() => setOdds(true)} style={s.boxInfo}>
            <Text style={s.hint}>{prize ? `🎉 Dapat ${prize.name}! Buka lagi?` : 'Satu gift acak dari daftar akan terkirim ke host.'}</Text>
            <Text style={s.topup}>Lihat peluang ›</Text>
          </Pressable>
        ) : null}

        {!asHost && !viewOnly && !box && selected?.jackpot ? (
        <View style={s.counts}>
          {COMBOS.map((c) => (
            <Pressable key={c} onPress={() => setCount(c)} style={[s.count, count === c && s.countOn]}>
              <Text style={[s.countText, count === c && s.countTextOn]}>x{c}</Text>
            </Pressable>
          ))}
        </View>
        ) : null}

        {viewOnly ? (
          <Text style={[s.hint, { textAlign: 'center', marginTop: 8 }]}>Angka ini adalah diamond yang kamu terima dari tiap gift. Gift dikirim oleh penonton.</Text>
        ) : (
        <View style={s.footer}>
          {asHost ? (
            <Text style={s.hint}>Pengguna yang memutuskan mengirim atau tidak</Text>
          ) : (
            <Pressable onPress={() => (onClose(), router.push('/topup'))} style={s.balance}>
              <Coin size={16} />
              <Text style={s.balanceText}>{number(coins)}</Text>
              <Text style={s.topup}>Top up ›</Text>
            </Pressable>
          )}
        </View>
        )}
        {!asHost && !box && selected && !enough ? <Text style={s.warn}>Saldo tidak cukup — top up dulu</Text> : null}
      </LinearGradient>
    </Modal>
  );
}

const GOLD = '#F5C451';
const s = StyleSheet.create({
  boxWrap: { width: '23%' },
  cellSend: { alignSelf: 'stretch', marginTop: 3, marginBottom: -8, marginHorizontal: -1 },
  cellSendIn: { height: 24, alignItems: 'center', justifyContent: 'center', borderBottomLeftRadius: 15, borderBottomRightRadius: 15 },
  cellSendText: { color: '#fff', fontWeight: '800', fontSize: 12 },
  cellFull: { width: '100%' },
  comboOnBox: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', zIndex: 5 },
  comboWrap: { width: 76, height: 76, alignItems: 'center', justifyContent: 'center' },
  comboRing: { position: 'absolute', width: 76, height: 76, borderRadius: 38, borderWidth: 3, borderColor: '#FFD45A' },
  combo: { width: 68, height: 68, borderRadius: 34, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: 'rgba(255,255,255,0.85)', shadowColor: '#EC4899', shadowOpacity: 0.7, shadowRadius: 10, shadowOffset: { width: 0, height: 2 }, elevation: 6 },
  comboCount: { color: '#FFD45A', fontSize: 15, fontWeight: '900', fontStyle: 'italic', textShadowColor: '#C2410C', textShadowRadius: 2, textShadowOffset: { width: 0, height: 1 }, lineHeight: 17 },
  comboText: { color: '#fff', fontSize: 12, fontWeight: '900', fontStyle: 'italic', letterSpacing: 0.5, textShadowColor: 'rgba(120,0,60,0.8)', textShadowRadius: 3, textShadowOffset: { width: 0, height: 1 } },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: { borderTopLeftRadius: 26, borderTopRightRadius: 26, paddingHorizontal: 14, paddingTop: 8, borderTopWidth: 1, borderLeftWidth: StyleSheet.hairlineWidth, borderRightWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(245,196,81,0.35)' },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: 'rgba(245,196,81,0.45)', marginBottom: 10 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  title: { fontSize: 15, fontWeight: '700', color: '#fff', flexShrink: 1, letterSpacing: 0.2 },
  closeBtn: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.1)' },
  tabs: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  tab: { paddingHorizontal: 16, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)' },
  tabOn: { backgroundColor: '#7C3AED', borderColor: 'rgba(253,230,138,0.85)', shadowColor: '#8B5CF6', shadowOpacity: 0.6, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 4 },
  tabText: { fontWeight: '600', fontSize: 12, color: 'rgba(255,255,255,0.7)' },
  tabTextOn: { color: '#fff' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingBottom: 6 },
  cell: {
    width: '23%',
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    backgroundColor: 'rgba(255,255,255,0.07)',
    gap: 3,
  },
  cellOn: { borderWidth: 1.5, borderColor: GOLD, backgroundColor: 'rgba(245,196,81,0.13)', shadowColor: GOLD, shadowOpacity: 0.45, shadowRadius: 9, shadowOffset: { width: 0, height: 0 }, elevation: 5 },
  tagX2: { position: 'absolute', top: 3, left: 3, width: 34, height: 17, zIndex: 2 },
  tagVip: { position: 'absolute', top: 3, right: 3, width: 36, height: 14.4, zIndex: 2 },
  luckyTag: { position: 'absolute', top: 5, right: 5, fontSize: 7, fontWeight: '900', color: '#fff', backgroundColor: '#10B981', paddingHorizontal: 4, paddingVertical: 1, borderRadius: 6, overflow: 'hidden', zIndex: 2 },
  lux: { position: 'absolute', top: 5, right: 5, fontSize: 7, fontWeight: '900', color: '#92400E', backgroundColor: '#FDE68A', paddingHorizontal: 4, paddingVertical: 1, borderRadius: 6, overflow: 'hidden', zIndex: 2 },
  name: { fontSize: 11, fontWeight: '600', color: '#fff', maxWidth: '90%' },
  priceRow: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: 'rgba(0,0,0,0.28)', borderRadius: 10, paddingHorizontal: 7, paddingVertical: 1.5 },
  price: { fontSize: 10, fontWeight: '700', color: '#FDE68A' },
  empty: { color: 'rgba(255,255,255,0.5)', paddingVertical: 30, textAlign: 'center', width: '100%' },
  counts: { flexDirection: 'row', gap: 6, marginTop: 10 },
  count: { flex: 1, alignItems: 'center', justifyContent: 'center', height: 32, borderRadius: radius.pill, borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)', backgroundColor: 'rgba(255,255,255,0.05)' },
  countOn: { borderColor: GOLD, backgroundColor: 'rgba(245,196,81,0.2)' },
  countText: { fontWeight: '600', fontSize: 12, color: 'rgba(255,255,255,0.7)' },
  countTextOn: { color: '#FDE68A', fontWeight: '800' },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12, gap: 12 },
  balance: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(255,255,255,0.08)', borderRadius: radius.pill, paddingVertical: 6, paddingHorizontal: 12, borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)' },
  balanceText: { fontWeight: '700', fontSize: 14, color: '#fff' },
  topup: { color: '#C4B5FD', fontWeight: '600', fontSize: 12, marginLeft: 4 },
  sendBtn: { height: 42, minWidth: 128, paddingHorizontal: 22, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.35)', shadowColor: '#EC4899', shadowOpacity: 0.5, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 6 },
  sendText: { color: '#fff', fontWeight: '800', fontSize: 14, letterSpacing: 0.3 },
  luckyHead: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 10 },
  luckyCellImg: { width: 44, height: 44 },
  luckyHeadImg: { width: 52, height: 52 },
  boxInfo: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10, gap: 8, backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)' },
  luckyEmoji: { fontSize: 38 },
  luckyTitle: { fontSize: 14, fontWeight: '700', color: '#fff' },
  oddsRow: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: 12, paddingVertical: 6, paddingHorizontal: 10 },
  chance: { marginLeft: 'auto', fontSize: 12, fontWeight: '700', color: '#FDE68A' },
  hint: { flex: 1, color: 'rgba(255,255,255,0.6)', fontSize: 11 },
  warn: { color: '#FCA5A5', fontSize: 11, marginTop: 6, textAlign: 'right' },
});
