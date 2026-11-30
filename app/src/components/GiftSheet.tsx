import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GiftIcon } from '@/components/GiftIcon';
import { Coin, GradientButton } from '@/components/ui';
import { useAuth } from '@/context/auth';
import { ApiError, api, errorMessage } from '@/lib/api';
import { compact, number } from '@/lib/format';
import { emitLuckyResult, playBoxReveal } from '@/lib/luckyFx';
import { LUXURY_PRICE, playGift, playWaUnlocked } from '@/lib/giftFx';
import { colors, radius } from '@/lib/theme';
import type { Gift, JackpotConfig, JackpotResult, LuckyConfig, Message, SendGiftResult, WhatsappStatus } from '@/lib/types';

const COUNTS = [1, 10, 99, 520];
const COMBOS = [1, 10, 20, 50, 100]; // Lucky Gift: combo tap
let cache: Gift[] | null = null;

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
  onQuickGift?: (gift: Gift) => void;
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

  useEffect(() => {
    if (!visible) return;
    api
      .get<Gift[]>('/api/gifts')
      .then((g) => {
        cache = g;
        setGifts(g);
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
    }
  }, [visible, asHost, viewOnly]);

  useEffect(() => {
    if (!visible || !preselect || !gifts) return;
    const g = gifts.find((x) => x.id === preselect.giftId);
    if (g) {
      setTab(isLuxury(g) ? 'luxury' : 'normal');
      setSelected(g);
      setCount(1);
    }
  }, [visible, preselect, gifts]);

  // Lucky (kotak + gift jackpot) hanya di live dan punya tab sendiri; tab Populer/Mewah tidak memuatnya
  const luckyTab = liveId != null && !asHost && !viewOnly && (!!lucky?.enabled || (gifts ?? []).some((g) => g.jackpot));
  const list = (gifts ?? []).filter((g) => (tab === 'lucky' ? !!g.jackpot && luckyTab : !g.jackpot && (tab === 'luxury') === isLuxury(g)));
  const showBox = luckyTab && !!lucky?.enabled && tab === 'lucky';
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

  const openBox = async () => {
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

  const showOdds = async () => {
    try {
      const c = await api.get<JackpotConfig>('/api/jackpot');
      const lines = c.table.map((t) => `x${t.mult}  ·  ${t.chancePercent}%`).join('\n');
      Alert.alert(
        'Peluang Lucky Gift',
        `Tiap gift diundi sendiri. Kalau menang, kamu dapat koin sebesar harga gift × pengali.\n\n${lines}\n\nKemenangan maksimal ${number(c.maxWin)} koin per undian.${c.pity > 0 ? `\nSetelah ${c.pity} undian kosong berturut-turut, undian berikutnya pasti menang.` : ''}${c.remainingSpend != null ? `\nSisa belanja Lucky Gift hari ini: ${number(c.remainingSpend)} koin.` : ''}`
      );
    } catch (e) {
      Alert.alert('Peluang', errorMessage(e));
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
          onQuickGift?.(selected);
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
      <View style={[s.sheet, { paddingBottom: insets.bottom + 12 }]}>
        <View style={s.handle} />
        <View style={s.header}>
          <Text style={s.title}>{viewOnly ? 'Daftar Gift' : asHost ? 'Minta Gift' : 'Kirim Gift'}{hostName && !viewOnly ? `${asHost ? ' dari' : ' ke'} ${hostName}` : ''}</Text>
          <Pressable onPress={onClose} hitSlop={10}>
            <Ionicons name="close" size={24} color={colors.textSub} />
          </Pressable>
        </View>

        <View style={s.tabs}>
          {(
            [
              ['normal', 'Populer'],
              ['luxury', '✨ Mewah'],
              ...(luckyTab ? ([['lucky', '🍀 Lucky']] as const) : []),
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
            <ScrollView style={{ maxHeight: 190 }} contentContainerStyle={{ gap: 6 }}>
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
          <ActivityIndicator color={colors.primary} style={{ marginVertical: 60 }} />
        ) : (
          <ScrollView style={{ height: 300 }} contentContainerStyle={s.grid}>
            {showBox && lucky ? (
              <Pressable
                testID="gift-lucky"
                onPress={() => {
                  setBox(true);
                  setSelected(null);
                  setPrize(null);
                  Haptics.selectionAsync().catch(() => {});
                }}
                style={[s.cell, box && s.cellOn]}
              >
                <Image source={require('../../assets/lucky-box.png')} style={s.luckyCellImg} resizeMode="contain" />
                <Text style={s.name} numberOfLines={1}>Lucky Box</Text>
                <View style={s.priceRow}>
                  <Coin size={11} />
                  <Text style={s.price}>{compact(lucky.price)}</Text>
                </View>
              </Pressable>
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
                    if (g.jackpot && !COMBOS.includes(count)) setCount(1);
                    if (!g.jackpot && !COUNTS.includes(count)) setCount(1);
                    Haptics.selectionAsync().catch(() => {});
                  }}
                  style={[s.cell, on && s.cellOn]}
                >
                  {g.hostMultiplier === 2 ? <Image source={require('../../assets/gift-x2.png')} style={s.tagX2} resizeMode="contain" /> : null}
                  {g.vipMin ? <Image source={require('../../assets/gift-vip.png')} style={s.tagVip} resizeMode="contain" /> : g.jackpot ? <Text style={s.luckyTag}>LUCKY</Text> : isLuxury(g) ? <Text style={s.lux}>MEWAH</Text> : null}
                  <GiftIcon icon={g.icon} imageUrl={g.imageUrl} size={44} />
                  <Text style={s.name} numberOfLines={1}>
                    {g.name}
                  </Text>
                  <View style={s.priceRow}>
                    {asHost ? <Text style={{ fontSize: 10 }}>💎</Text> : <Coin size={11} />}
                    <Text style={s.price}>{compact(asHost ? g.hostIncome ?? 0 : g.price)}</Text>
                  </View>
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

        {selected?.jackpot && !asHost && !viewOnly && !box ? (
          <Pressable onPress={showOdds} style={s.boxInfo}>
            <Text style={s.hint}>🍀 Lucky Gift: tiap gift bisa menang koin kembali.</Text>
            <Text style={s.topup}>Lihat peluang ›</Text>
          </Pressable>
        ) : null}

        {!asHost && !viewOnly && !box ? (
        <View style={s.counts}>
          {(selected?.jackpot ? COMBOS : COUNTS).map((c) => (
            <Pressable key={c} onPress={() => setCount(c)} style={[s.count, count === c && s.countOn]}>
              <Text style={[s.countText, count === c && s.countTextOn]}>x{c}</Text>
            </Pressable>
          ))}
        </View>
        ) : null}

        {viewOnly ? (
          <Text style={[s.hint, { textAlign: 'center', marginTop: 8 }]}>Angka 💎 adalah diamond yang kamu terima dari tiap gift. Gift dikirim oleh penonton.</Text>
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
          <GradientButton onPress={box ? openBox : asHost ? request : send} loading={sending} disabled={box ? !lucky || (lucky.remainingToday != null && lucky.remainingToday <= 0) : !selected} style={{ minWidth: 150 }}>
            <Text style={s.sendText}>{box ? (lucky && lucky.remainingToday != null && lucky.remainingToday <= 0 ? 'Batas harian habis' : `Buka · ${compact(lucky?.price ?? 0)}`) : asHost ? (selected ? 'Permintaan' : 'Pilih gift') : selected ? `Kirim · ${compact(total)}` : 'Pilih gift'}</Text>
          </GradientButton>
        </View>
        )}
        {!asHost && !box && selected && !enough ? <Text style={s.warn}>Saldo tidak cukup — top up dulu</Text> : null}
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: colors.overlay },
  sheet: { backgroundColor: colors.surface, borderTopLeftRadius: 26, borderTopRightRadius: 26, paddingHorizontal: 16, paddingTop: 8 },
  handle: { alignSelf: 'center', width: 42, height: 5, borderRadius: 3, backgroundColor: colors.border, marginBottom: 8 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  title: { fontSize: 18, fontWeight: '800', color: colors.text, flexShrink: 1 },
  tabs: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  tab: { paddingHorizontal: 16, paddingVertical: 7, borderRadius: radius.pill, backgroundColor: colors.surfaceAlt },
  tabOn: { backgroundColor: colors.primary },
  tabText: { fontWeight: '700', color: colors.textSub },
  tabTextOn: { color: '#fff' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingBottom: 6 },
  cell: {
    width: '23%',
    alignItems: 'center',
    paddingVertical: 10,
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: 'transparent',
    backgroundColor: colors.surfaceAlt,
    gap: 2,
  },
  cellOn: { borderColor: colors.pink, backgroundColor: '#FFF0F7' },
  tagX2: { position: 'absolute', top: 2, left: 2, width: 34, height: 17, zIndex: 2 },
  tagVip: { position: 'absolute', top: 2, right: 2, width: 36, height: 14.4, zIndex: 2 },
  luckyTag: { position: 'absolute', top: 4, right: 4, fontSize: 7, fontWeight: '900', color: '#fff', backgroundColor: '#10B981', paddingHorizontal: 3, borderRadius: 4, overflow: 'hidden' },
  lux: { position: 'absolute', top: 4, right: 4, fontSize: 7, fontWeight: '900', color: '#B45309', backgroundColor: '#FDE68A', paddingHorizontal: 3, borderRadius: 4, overflow: 'hidden' },
  name: { fontSize: 12, fontWeight: '700', color: colors.text, maxWidth: '90%' },
  priceRow: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  price: { fontSize: 11, fontWeight: '700', color: colors.textSub },
  empty: { color: colors.textDim, paddingVertical: 30, textAlign: 'center', width: '100%' },
  counts: { flexDirection: 'row', gap: 8, marginTop: 10 },
  count: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: radius.pill, borderWidth: 1.5, borderColor: colors.border },
  countOn: { borderColor: colors.primary, backgroundColor: '#F3E8FF' },
  countText: { fontWeight: '800', color: colors.textSub },
  countTextOn: { color: colors.primaryDark },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, gap: 12 },
  balance: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  balanceText: { fontWeight: '800', fontSize: 16, color: colors.text },
  topup: { color: colors.primary, fontWeight: '700', marginLeft: 4 },
  sendText: { color: '#fff', fontWeight: '800', fontSize: 16 },
  luckyHead: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 10 },
  luckyCellImg: { width: 44, height: 44 },
  luckyHeadImg: { width: 52, height: 52 },
  boxInfo: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10, gap: 8 },
  luckyEmoji: { fontSize: 38 },
  luckyTitle: { fontSize: 16, fontWeight: '800', color: colors.text },
  oddsRow: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.surfaceAlt, borderRadius: radius.md, paddingVertical: 6, paddingHorizontal: 10 },
  chance: { marginLeft: 'auto', fontSize: 12, fontWeight: '800', color: colors.primaryDark },
  hint: { flex: 1, color: colors.textDim, fontSize: 12 },
  warn: { color: colors.danger, fontSize: 12, marginTop: 6, textAlign: 'right' },
});
