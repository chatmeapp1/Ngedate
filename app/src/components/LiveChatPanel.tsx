import { Ionicons } from '@expo/vector-icons';
import { Diamond } from '@/components/ui';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, FlatList, Keyboard, Platform, Pressable, StyleSheet, View, type TextInput as RNTextInput } from 'react-native';
import { Image } from 'expo-image';
import { LiveMessagesSheet } from '@/components/LiveMessagesSheet';
import { useRealtime } from '@/context/realtime';
import { HostLevelBadge, LevelBadge, VipBadge } from '@/components/Badges';
import { GiftIcon } from '@/components/GiftIcon';
import { Text, TextInput } from '@/components/I18nText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, errorMessage } from '@/lib/api';
import { number } from '@/lib/format';
import { LIVE_WELCOME } from '@/lib/liveNotice';
import { useLiveTools } from '@/lib/liveTools';
import { TranslateLink } from '@/components/TranslateLink';
import type { LiveChatMessage } from '@/lib/types';
import { useAuth } from '@/context/auth';

/** Obrolan live: pemberitahuan pembuka, daftar komentar, dan kolom ketik. Dipakai penonton dan host. */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const GIFT_ICON = require('../../assets/gift-icon.webp');

// Warna bubble & garis tepi mengikuti tingkat VIP (sama dengan papan nama masuk): 1 hijau, 2 biru, 3 ungu, 4 emas, 5 merah
const VIP_BUBBLE = ['#16A34A', '#2563EB', '#9333EA', '#D97706', '#DC2626'];
function vipBubble(vip?: number) {
  if (!vip || vip < 1) return null;
  const c = VIP_BUBBLE[Math.min(5, vip) - 1];
  return { backgroundColor: c + '73', borderWidth: 1.5, borderColor: c } as const;
}

export function LiveChatPanel({ liveId, chat, canSend = true, bottomInset, onMore, onGift, onGame, onOpenGame, footer, kbListMax, listMax, webCompact = false }: { liveId: number; chat: LiveChatMessage[]; canSend?: boolean; bottomInset: number; onMore?: () => void; onGift?: () => void; onGame?: () => void; onOpenGame?: (game?: string) => void; footer?: ReactNode; kbListMax?: number; listMax?: number; webCompact?: boolean }) {
  const translateOn = useLiveTools().translate;
  const listRef = useRef<FlatList<LiveChatMessage>>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [msgOpen, setMsgOpen] = useState(false);
  // Tag / balas: ketuk baris obrolan orang lain
  const [replyTo, setReplyTo] = useState<{ id: number; displayName: string } | null>(null);
  const inputRef = useRef<RNTextInput>(null);
  const me = useAuth().user?.id;
  const tag = (u: LiveChatMessage['user']) => {
    if (!canSend || u.id === me || u.id <= 0) return;
    setReplyTo({ id: u.id, displayName: u.displayName });
    setTimeout(() => inputRef.current?.focus(), 50);
  };
  const { unread } = useRealtime();
  // Android edge-to-edge: layar tidak mengecil saat keyboard muncul, jadi kolom komentar dinaikkan setinggi keyboard
  const [kbH, setKbH] = useState(0);
  const insets = useSafeAreaInsets(); // tinggi keyboard yang dilaporkan Android tidak termasuk bilah navigasi, padahal keyboard menutupinya
  useEffect(() => {
    const a = Keyboard.addListener('keyboardDidShow', (e) => setKbH(e.endCoordinates?.height ?? 0));
    const b = Keyboard.addListener('keyboardDidHide', () => setKbH(0));
    return () => {
      a.remove();
      b.remove();
    };
  }, []);

  // Daftar terbalik (inverted): pesan terbaru selalu menempel di bawah tanpa perlu menggulir.
  // Dulu daftar digulir paksa ke bawah setiap ada pesan + pesan lama dibuang dari atas, membuat chat melompat naik-turun saat ramai.
  const data = useMemo(() => chat.filter((m) => !m.quiet).reverse(), [chat]);

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      await api.post(`/api/live/${liveId}/chat`, { body, replyTo: replyTo?.id });
      setText('');
      setReplyTo(null);
    } catch (e) {
      Alert.alert('Pesan tidak terkirim', errorMessage(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <View style={[s.bottom, { paddingBottom: kbH > 0 ? kbH + insets.bottom + 8 : bottomInset }]} pointerEvents="box-none">
      <FlatList
        ref={listRef}
        data={data}
        inverted
        removeClippedSubviews={false}
        keyExtractor={(m) => m.id}
        style={[s.chatList, kbH > 0 && kbListMax ? { maxHeight: kbListMax } : listMax ? { maxHeight: listMax } : null]}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={footer ? <>{footer}</> : null}
        ListFooterComponent={
          <View style={s.notice}>
            <Text style={s.msgText}>
              <Text style={s.noticeTag}>Pemberitahuan  </Text>
              {LIVE_WELCOME}
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          const u = item.user;
          // Semua baris obrolan berada dalam bubble biru: lencana level + VIP, nama, lalu isinya
          const badges = (
            <>
              {/* tinggi sama: lencana level (lambang 1,18x ukuran) = tinggi lencana VIP */}
              {u.isHost && u.level != null ? <HostLevelBadge level={u.level} size={16} style={{ alignSelf: 'center' }} /> : null}
              {!u.isHost && u.level != null ? <LevelBadge level={u.level} size={14} style={{ alignSelf: 'center' }} /> : null}
              {u.vip ? <VipBadge vip={u.vip} size={16.5} /> : null}
            </>
          );
          if (item.join) {
            return (
              <View style={[s.bubble, s.bubbleJoin]}>
                {badges}
                <Text style={s.bubbleText} numberOfLines={1}>
                  <Text style={s.bName}>{u.displayName}</Text>
                  <Text style={s.bJoin}> bergabung</Text>
                </Text>
              </View>
            );
          }
          if (item.boxInfo) {
            return (
              <View style={[s.bubble, s.bubbleBox]}>
                <Text style={s.boxText}>
                  Selamat! <Text style={s.boxName}>{u.displayName}</Text>
                  {(item.boxInfo.boxes ?? 1) > 1 ? <> membuka <Text style={s.boxGift}>{item.boxInfo.boxes} Lucky Box</Text> dan</> : null} mendapatkan{' '}
                  <Text style={s.boxGift}>{item.boxInfo.items?.length ? item.boxInfo.items.map((it) => `${it.name} x${it.count}`).join(', ') : `${item.boxInfo.gift.name} x1`}</Text> senilai{' '}
                  <Text style={s.boxGift}>{item.boxInfo.hostIncome != null ? <><Diamond size={12} />{number(item.boxInfo.hostIncome)}</> : number(item.boxInfo.value)}</Text>
                  {(item.boxInfo.boxes ?? 1) > 1 ? ' untuk host!' : <> dari <Text style={s.boxGift}>Lucky Box</Text> untuk host!</>}
                </Text>
              </View>
            );
          }
          if (item.system) {
            // Pengumuman sistem (mis. Host Misteri)
            return (
              <View style={[s.bubble, s.bubbleBox]}>
                <Text style={s.boxText}>{item.body}</Text>
              </View>
            );
          }
          if (item.parkWin) {
            return (
              <View style={[s.bubble, s.bubbleBox]}>
                <Text style={s.boxText}>
                  Selamat <Text style={s.boxName}>{u.displayName}</Text> mendapatkan <Text style={s.boxGift}>{number(item.parkWin.coins)}</Text> coin dari game {item.parkWin.game || 'Gready Park'}
                  {onOpenGame ? (
                    <Text style={s.openLink} onPress={() => onOpenGame(item.parkWin?.game)}>
                      {'  '}Open
                    </Text>
                  ) : null}
                </Text>
              </View>
            );
          }
          if (item.winInfo) {
            return (
              <View style={[s.bubble, s.bubbleBox]}>
                <Text style={s.boxText}>
                  Selamat <Text style={s.boxName}>{u.displayName}</Text> mendapatkan <Text style={s.boxGift}>{number(item.winInfo.coins)}</Text> dari{' '}
                  <Text style={s.boxGift}>
                    {item.winInfo.giftName ?? 'Lucky'} x{item.winInfo.bestMult}
                  </Text>
                </Text>
              </View>
            );
          }
          if (item.gift) {
            return (
              <View style={[s.bubble, vipBubble(u.vip)]}>
                {badges}
                <Text style={s.bubbleText}>
                  <Text style={s.bName}>{u.displayName}: </Text>
                  <Text style={s.bGift}>{item.giftInfo ? `mengirim ${item.giftInfo.name}` : item.body.replace('🎁 ', '')}</Text>
                </Text>
                {item.giftInfo ? <GiftIcon icon={item.giftInfo.icon} imageUrl={item.giftInfo.imageUrl} size={22} /> : null}
                {item.giftInfo ? <Text style={s.bGift}>x{item.giftInfo.count}</Text> : null}
              </View>
            );
          }
          const forMe = !!item.mention && item.mention.id === me;
          return (
            <Pressable onPress={() => tag(u)} style={[s.bubble, vipBubble(u.vip), forMe && s.bubbleMe]}>
              {badges}
              <Text style={s.bubbleText}>
                <Text style={[s.bName, u.isHost && { color: '#FDE047' }]}>
                  {u.isHost && u.level == null ? '★ ' : ''}
                  {u.displayName}:{' '}
                </Text>
                {item.mention ? <Text style={s.mention}>@{item.mention.displayName} </Text> : null}
                {item.body}
              </Text>
              {translateOn && item.body ? <TranslateLink text={item.body} light /> : null}
            </Pressable>
          );
        }}
      />
      {canSend && replyTo ? (
        <View style={s.replyBar}>
          <Ionicons name="return-down-forward" size={14} color="#FDE047" />
          <Text style={s.replyText} numberOfLines={1}>
            Membalas <Text style={s.mention}>@{replyTo.displayName}</Text>
          </Text>
          <Pressable onPress={() => setReplyTo(null)} hitSlop={10}>
            <Ionicons name="close-circle" size={18} color="rgba(255,255,255,0.75)" />
          </Pressable>
        </View>
      ) : null}
      {canSend ? (
        <View style={[s.composer, webCompact && Platform.OS === 'web' && s.composerWeb]}>
          <TextInput
            ref={inputRef}
            value={text}
            onChangeText={setText}
            placeholder={replyTo ? `Balas ${replyTo.displayName}…` : 'Ketik komentar…'}
            placeholderTextColor="rgba(255,255,255,0.6)"
            style={[s.input, webCompact && Platform.OS === 'web' && s.inputWeb]}
            maxLength={200}
            returnKeyType="send"
            onSubmitEditing={send}
            blurOnSubmit={false}
          />
          <Pressable onPress={send} disabled={!text.trim() || sending} style={[s.btn, s.dark, webCompact && Platform.OS === 'web' && s.btnWeb]} hitSlop={6}>
            <Ionicons name="paper-plane" size={18} color={text.trim() ? '#A5B4FC' : 'rgba(165,180,252,0.4)'} style={{ marginLeft: -1, marginTop: 1 }} />
          </Pressable>
          <Pressable onPress={() => setMsgOpen(true)} style={[s.btn, s.dark]} hitSlop={6}>
            <Ionicons name="chatbubble-ellipses" size={19} color="#F9A8D4" />
            {unread > 0 ? (
              <View style={s.msgBadge}>
                <Text style={s.msgBadgeText}>{unread > 99 ? '99+' : unread}</Text>
              </View>
            ) : null}
          </Pressable>
          {onGift ? (
            <Pressable onPress={onGift} style={[s.btn, webCompact && Platform.OS === 'web' && s.btnWeb]} hitSlop={6}>
              <Image source={GIFT_ICON} style={{ width: 36, height: 36 }} contentFit="contain" />
            </Pressable>
          ) : null}
          {onGame ? (
            <Pressable onPress={onGame} style={[s.btn, s.dark]} hitSlop={6}>
              <Ionicons name="game-controller" size={20} color="#86EFAC" />
            </Pressable>
          ) : null}
          {onMore ? (
            <Pressable onPress={onMore} style={[s.btn, s.dark]} hitSlop={6}>
              <Ionicons name="ellipsis-vertical" size={18} color="#fff" />
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <LiveMessagesSheet visible={msgOpen} onClose={() => setMsgOpen(false)} />
    </View>
  );
}

const s = StyleSheet.create({
  mention: { color: '#FDE047', fontWeight: '700' },
  bubbleMe: { borderWidth: 1.5, borderColor: '#FDE047' },
  replyBar: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', maxWidth: '85%', marginBottom: 6, marginLeft: 10, paddingHorizontal: 10, height: 28, borderRadius: 14, backgroundColor: 'rgba(0,0,0,0.45)' },
  replyText: { color: '#fff', fontSize: 12, flexShrink: 1 },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 12 },
  chatList: { maxHeight: 200, marginBottom: 8 },
  notice: { alignSelf: 'flex-start', backgroundColor: 'rgba(16,64,32,0.8)', borderRadius: 14, paddingHorizontal: 10, paddingVertical: 6, marginBottom: 4, maxWidth: '88%' },
  noticeTag: { color: '#86EFAC', fontSize: 11.5, fontWeight: '400' },
  bubble: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(29,78,216,0.58)', borderRadius: 18, paddingHorizontal: 10, paddingVertical: 5, marginBottom: 5, maxWidth: '90%' },
  bubbleBox: { backgroundColor: 'rgba(40,30,25,0.6)', borderRadius: 16, alignItems: 'flex-start' },
  boxText: { color: '#fff', fontSize: 12, fontWeight: '400', lineHeight: 17 },
  boxName: { color: '#7DD3FC', fontSize: 11.5, fontWeight: '400' },
  openLink: { color: '#86EFAC', fontSize: 12, fontWeight: '700', textDecorationLine: 'underline' },
  boxGift: { color: '#FDE047', fontSize: 12, fontWeight: '400' },
  bubbleWin: { backgroundColor: 'rgba(22,163,74,0.9)' },
  winText: { color: '#fff', fontWeight: '600', fontSize: 13, flexShrink: 1 },
  bubbleJoin: { backgroundColor: 'rgba(29,78,216,0.42)' },
  bubbleText: { color: '#fff', fontSize: 11.5, lineHeight: 16, fontWeight: '400', flexShrink: 1 },
  bName: { color: '#BAE6FD', fontSize: 11, fontWeight: '400' },
  bJoin: { color: 'rgba(255,255,255,0.85)' },
  bGift: { color: '#FDE047', fontSize: 11.5, fontWeight: '400' },
  joinMsg: { alignSelf: 'flex-start', backgroundColor: 'rgba(0,0,0,0.32)', borderRadius: 16, paddingHorizontal: 10, paddingVertical: 3, marginBottom: 4, maxWidth: '85%' },
  joinText: { color: 'rgba(255,255,255,0.8)', fontSize: 11, fontWeight: '400' },
  joinName: { color: '#7DD3FC', fontSize: 11, fontWeight: '400' },
  giftMsg: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(37,99,235,0.5)', borderRadius: 20, paddingHorizontal: 12, paddingVertical: 4, marginBottom: 4, maxWidth: '90%' },
  giftName: { color: '#BAE6FD', fontSize: 11, fontWeight: '400', flexShrink: 1 },
  giftText: { color: '#FDE047', fontSize: 11.5, fontWeight: '400' },
  msg: { alignSelf: 'flex-start', backgroundColor: 'rgba(0,0,0,0.38)', borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5, marginBottom: 4, maxWidth: '85%' },
  msgText: { color: '#fff', fontSize: 11.5, lineHeight: 16, fontWeight: '400' },
  msgName: { color: '#C4B5FD', fontSize: 11, fontWeight: '400' },
  composer: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  composerWeb: { gap: 5, width: '100%', flexWrap: 'nowrap' },
  inputWeb: { minWidth: 0, flexShrink: 1, height: 38, paddingHorizontal: 12 },
  btnWeb: { width: 32, height: 36, flexShrink: 0 },
  input: { flex: 1, height: 36, borderRadius: 18, backgroundColor: 'rgba(0,0,0,0.45)', color: '#fff', paddingHorizontal: 16, fontSize: 13, fontWeight: '400' },
  btn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  dark: { backgroundColor: 'rgba(0,0,0,0.45)' },
  grad: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  msgBadge: { position: 'absolute', top: -3, right: -3, minWidth: 17, height: 17, borderRadius: 9, backgroundColor: '#EF4444', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4, borderWidth: 1.5, borderColor: '#fff' },
  msgBadgeText: { color: '#fff', fontSize: 9, fontWeight: '700' },
});
