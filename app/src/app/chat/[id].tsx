import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { withFont } from '@/lib/font';
import { ActivityIndicator, Alert, FlatList, Keyboard, KeyboardAvoidingView, Linking, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { RawText, Text } from '@/components/I18nText';
import { TranslateLink } from '@/components/TranslateLink';
import { tr } from '@/lib/i18n';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmojiPicker } from '@/components/EmojiPicker';
import { GiftIcon } from '@/components/GiftIcon';
import { MediaBubble } from '@/components/ChatMedia';
import { LockedMedia, PrivateMediaSheet } from '@/components/PrivateMedia';
import { GiftSheet } from '@/components/GiftSheet';
import { SafetyMenu } from '@/components/SafetyMenu';
import { Avatar, Coin, Diamond } from '@/components/ui';
import { Verified } from '@/components/Verified';
import { useAuth } from '@/context/auth';
import { useNoCapture } from '@/lib/noCapture';
import { useRealtime } from '@/context/realtime';
import { ApiError, api, errorMessage } from '@/lib/api';
import { compact, lastSeen, number } from '@/lib/format';
import { isOpenChat, playGift, playWaUnlocked, setOpenChat } from '@/lib/giftFx';
import { emitRealtime, onRealtime, onRealtimeConnect } from '@/lib/realtime';
import { DarkStatus } from '@/components/DarkStatus';
import { usePalette, type Palette } from '@/lib/palette';
import { gradients, radius } from '@/lib/theme';
import type { Conversation, Host, Message, SendGiftResult, WhatsappStatus } from '@/lib/types';

const PAGE = 30;

const time = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export default function ChatRoom() {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const { id } = useLocalSearchParams<{ id: string }>();
  const convId = Number(id);
  // Tandai obrolan ini sedang tampil: efek gift DM hanya diputar di sini
  useFocusEffect(
    useCallback(() => {
      setOpenChat(convId);
      return () => {
        if (isOpenChat(convId)) setOpenChat(null);
      };
    }, [convId])
  );
  const insets = useSafeAreaInsets();
  const { user, refreshMe } = useAuth();
  // Pengguna biasa tidak bisa screenshot / rekam layar di sini (host & admin tetap bisa)
  useNoCapture(user?.role === 'user', 'chat');
  const { refreshUnread } = useRealtime();

  const [conv, setConv] = useState<Conversation | null>(null);
  const [host, setHost] = useState<Host | null>(null);
  const [messages, setMessages] = useState<Message[]>([]); // terbaru di depan (list terbalik)
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [typing, setTyping] = useState(false);
  const [wa, setWa] = useState<WhatsappStatus | null>(null);
  const [giftOpen, setGiftOpen] = useState(false);
  const noMore = useRef(false);
  const lastTypingSent = useRef(0);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const myId = user?.id;
  const peerName = useRef<string | undefined>(undefined);
  peerName.current = conv?.peer?.displayName;
  // Sesama host terverifikasi: chat gratis, diperlakukan seperti sisi host di kedua arah
  const hostPair = !!(user?.role === 'host' && user?.verified && conv?.peer?.role === 'host' && conv?.peer?.verified);
  const isUser = conv?.role === 'user' && !hostPair;
  const isUserRef = useRef(isUser);
  isUserRef.current = isUser;
  const price = isUser ? host?.chatPrice ?? 0 : 0;

  // ---------- Memuat data ----------
  const markRead = useCallback(() => {
    api
      .post(`/api/conversations/${convId}/read`)
      .then(refreshUnread)
      .catch(() => {});
  }, [convId, refreshUnread]);

  const loadWa = useCallback(() => {
    api.get<WhatsappStatus>(`/api/conversations/${convId}/whatsapp`).then(setWa).catch(() => {});
  }, [convId]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [c, msgs] = await Promise.all([
          api.get<Conversation>(`/api/conversations/${convId}`),
          api.get<Message[]>(`/api/conversations/${convId}/messages?limit=${PAGE}`),
        ]);
        if (!alive) return;
        setConv(c);
        setMessages([...msgs].reverse());
        noMore.current = msgs.length < PAGE;
        if (c.role === 'user' && c.peer) {
          api.get<Host>(`/api/hosts/${c.peer.id}`).then((h) => alive && setHost(h)).catch(() => {});
        }
        loadWa();
        markRead();
      } catch (e) {
        Alert.alert('Gagal membuka chat', errorMessage(e));
        router.back();
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [convId, loadWa, markRead]);

  // Perbarui status online saat kembali ke layar ini
  useFocusEffect(
    useCallback(() => {
      api.get<Conversation>(`/api/conversations/${convId}`).then(setConv).catch(() => {});
    }, [convId])
  );

  const loadOlder = async () => {
    if (loadingMore || noMore.current || !messages.length) return;
    setLoadingMore(true);
    try {
      const oldest = messages[messages.length - 1].id;
      const older = await api.get<Message[]>(`/api/conversations/${convId}/messages?limit=${PAGE}&before=${oldest}`);
      noMore.current = older.length < PAGE;
      setMessages((cur) => [...cur, ...[...older].reverse()]);
    } catch {
      // coba lagi saat scroll berikutnya
    } finally {
      setLoadingMore(false);
    }
  };

  // ---------- Realtime ----------
  const addMessage = useCallback((m: Message) => {
    setMessages((cur) => (cur.some((x) => x.id === m.id) ? cur : [m, ...cur]));
  }, []);

  // Muat ulang pesan terbaru dan gabungkan (dipakai saat socket tersambung ulang)
  const syncLatest = useCallback(async () => {
    try {
      const [c, msgs] = await Promise.all([
        api.get<Conversation>(`/api/conversations/${convId}`),
        api.get<Message[]>(`/api/conversations/${convId}/messages?limit=${PAGE}`),
      ]);
      setConv(c);
      setMessages((cur) => {
        const byId = new Map(cur.map((m) => [m.id, m]));
        for (const m of msgs) byId.set(m.id, { ...byId.get(m.id), ...m });
        return [...byId.values()].sort((a, b) => b.id - a.id);
      });
      markRead();
    } catch {
      // coba lagi pada sambungan berikutnya
    }
  }, [convId, markRead]);

  const setStatus = useCallback((ids: number[], status: Message['paymentStatus']) => {
    const set = new Set(ids);
    setMessages((cur) => cur.map((m) => (set.has(m.id) ? { ...m, paymentStatus: status } : m)));
  }, []);

  useEffect(() => {
    const offs = [
      onRealtimeConnect(() => {
        syncLatest();
      }),
      onRealtime<{ conversationId: number; message: Message; conversation: Conversation }>('message:new', (e) => {
        if (e.conversationId !== convId) return;
        addMessage(e.message);
        if (e.conversation) setConv(e.conversation);
        if (e.message.senderId !== myId) {
          setTyping(false);
          markRead();
        }
        // Efek gift hanya saat obrolan ini sedang tampil (bukan saat room live terbuka di atasnya)
        if (e.message.type === 'gift' && e.message.gift && isOpenChat(convId)) {
          const g = e.message.gift;
          playGift({
            messageId: e.message.id,
            giftId: g.id,
            name: g.name,
            icon: g.icon,
            imageUrl: g.imageUrl,
            videoUrl: g.animationUrl,
            soundUrl: g.soundUrl,
            // Host melihat diamond yang ia terima, bukan harga gift
            hostIncome: isUserRef.current ? null : e.message.hostIncome,
            blend: g.animationBlend,
            alphaUrl: g.animationAlphaUrl,
            alphaLayout: g.animationAlphaLayout,
            dim: true,
            count: g.count,
            price: g.price,
            category: g.category,
            total: e.message.price,
            from: e.message.senderId !== myId ? peerName.current : undefined,
          });
        }
        if (e.message.type !== 'text') loadWa();
      }),
      // Hasil review admin untuk media privat: host melihat statusnya; pengguna menghapusnya dari daftar bila ditolak/dihapus
      onRealtime<{ conversationId: number; messageId: number; status: 'approved' | 'rejected'; reason: string | null }>('media:review', (e) => {
        if (e.conversationId !== convId) return;
        setMessages((cur) =>
          isUserRef.current && e.status === 'rejected'
            ? cur.filter((m) => m.id !== e.messageId)
            : cur.map((m) => (m.id === e.messageId ? { ...m, mediaReview: e.status, mediaReviewReason: e.reason, mediaUrl: e.status === 'rejected' ? null : m.mediaUrl } : m))
        );
      }),
      onRealtime<{ conversationId: number; messageId: number }>('giftreq:done', (e) => {
        if (e.conversationId === convId) setMessages((cur) => cur.map((m) => (m.id === e.messageId ? { ...m, giftRequest: 'done' } : m)));
      }),
      onRealtime<{ conversationId: number; messageId: number }>('media:unlocked', (e) => {
        if (e.conversationId === convId) setMessages((cur) => cur.map((m) => (m.id === e.messageId ? { ...m, mediaUnlocked: true } : m)));
      }),
      onRealtime<{ conversationId: number; messageIds: number[] }>('chat:settled', (e) => {
        if (e.conversationId === convId) setStatus(e.messageIds, 'paid');
      }),
      onRealtime<{ conversationId: number; messageIds: number[]; amount: number }>('chat:refunded', (e) => {
        if (e.conversationId === convId) setStatus(e.messageIds, 'refunded');
      }),
      onRealtime<{ conversationId: number; userId: number }>('typing', (e) => {
        if (e.conversationId !== convId || e.userId === myId) return;
        setTyping(true);
        if (typingTimer.current) clearTimeout(typingTimer.current);
        typingTimer.current = setTimeout(() => setTyping(false), 3500);
      }),
      onRealtime<{ conversationId: number }>('wa:unlocked', (e) => {
        if (e.conversationId !== convId) return;
        api
          .get<WhatsappStatus>(`/api/conversations/${convId}/whatsapp`)
          .then((w) => {
            setWa(w);
            playWaUnlocked(convId, peerName.current, w.link);
          })
          .catch(() => {});
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [convId, myId, addMessage, setStatus, markRead, loadWa, syncLatest]);

  // ---------- Kirim ----------
  const onChangeText = (v: string) => {
    setText(v);
    if (Date.now() - lastTypingSent.current > 2500 && v.trim()) {
      lastTypingSent.current = Date.now();
      emitRealtime('typing', { conversationId: convId });
    }
  };

  // Keyboard terlihat atau tidak. KeyboardAvoidingView hanya aktif saat keyboard muncul: setelah keyboard ditutup di Android
  // ia bisa menyisakan padding bawah (kolom ketik terlalu ke atas), jadi dimatikan saat keyboard tertutup.
  const [kbShown, setKbShown] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKbShown(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKbShown(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  // Emoji: sisipkan di posisi kursor; panel menggantikan keyboard
  const [emojiOpen, setEmojiOpen] = useState(false);
  const inputRef = useRef<TextInput>(null);
  const sel = useRef({ start: 0, end: 0 });
  const toggleEmoji = () => {
    if (emojiOpen) {
      setEmojiOpen(false);
      inputRef.current?.focus();
    } else {
      Keyboard.dismiss();
      setEmojiOpen(true);
    }
  };
  const addEmoji = (e: string) => {
    setText((cur) => {
      const start = Math.min(sel.current.start, cur.length);
      const end = Math.min(sel.current.end, cur.length);
      const next = (cur.slice(0, start) + e + cur.slice(end)).slice(0, 1000);
      const pos = start + e.length;
      sel.current = { start: pos, end: pos };
      return next;
    });
  };

  // Host: kirim foto/video privat berharga
  const [privateOpen, setPrivateOpen] = useState(false);
  const sendPrivate = async (kind: 'image' | 'video', price: number) => {
    if (sending) return;
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: [kind === 'image' ? 'images' : 'videos'],
      quality: 0.85,
      videoMaxDuration: 300,
    });
    if (res.canceled) return;
    const a = res.assets[0];
    if (kind === 'video' && a.duration && a.duration > 300_000) {
      Alert.alert('Video terlalu panjang', 'Video privat maksimal 5 menit. Pilih video yang lebih pendek.');
      return;
    }
    if (a.fileSize && a.fileSize > 80 * 1024 * 1024) {
      Alert.alert('File terlalu besar', 'Ukuran maksimal 80 MB. Pilih file yang lebih kecil.');
      return;
    }
    setSending(true);
    try {
      const mime = a.mimeType ?? (kind === 'video' ? 'video/mp4' : 'image/jpeg');
      const form = new FormData();
      form.append('file', { uri: a.uri, name: `${kind === 'video' ? 'video' : 'foto'}.${mime.split('/')[1] ?? 'jpg'}`, type: mime } as unknown as Blob);
      form.append('price', String(price));
      const r = await api.post<{ message: Message }>(`/api/conversations/${convId}/private-media`, form);
      addMessage(r.message);
    } catch (e) {
      Alert.alert('Gagal mengirim', errorMessage(e));
    } finally {
      setSending(false);
    }
  };

  // Pengguna: buka foto/video privat dengan koin
  const [unlocking, setUnlocking] = useState<number | null>(null);
  const unlockMedia = (m: Message) => {
    const price = m.mediaPrice ?? 0;
    Alert.alert(
      m.type === 'image' ? 'Buka foto privat?' : 'Buka video privat?',
      `${number(price)} koin akan dipotong dari saldomu.`,
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: `Buka · ${number(price)} koin`,
          onPress: async () => {
            setUnlocking(m.id);
            try {
              const r = await api.post<{ message: Message }>(`/api/conversations/${convId}/media/${m.id}/unlock`);
              setMessages((cur) => cur.map((x) => (x.id === m.id ? { ...x, ...r.message } : x)));
              refreshMe();
            } catch (e) {
              if (e instanceof ApiError && e.code === 'INSUFFICIENT_COINS') {
                Alert.alert('Koin tidak cukup', `Buka media ini butuh ${number(price)} koin.`, [
                  { text: 'Nanti', style: 'cancel' },
                  { text: 'Top up', onPress: () => router.push('/topup') },
                ]);
              } else {
                Alert.alert('Gagal membuka', errorMessage(e));
              }
            } finally {
              setUnlocking(null);
            }
          },
        },
      ]
    );
  };

  // Kirim foto/video (khusus VIP)
  const pickMedia = async () => {
    if ((user?.membership?.vip ?? 0) < 1) {
      Alert.alert('Khusus VIP', 'Kirim foto dan video tersedia untuk pengguna VIP. Top up untuk jadi VIP.', [
        { text: 'Nanti', style: 'cancel' },
        { text: 'Lihat VIP', onPress: () => router.push('/vip') },
      ]);
      return;
    }
    if (sending) return;
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images', 'videos'], quality: 0.7, videoMaxDuration: 60 });
    if (res.canceled) return;
    const a = res.assets[0];
    const isVideo = a.type === 'video';
    if (a.fileSize && a.fileSize > 15 * 1024 * 1024) {
      Alert.alert('File terlalu besar', 'Ukuran maksimal 15 MB. Pilih file yang lebih kecil.');
      return;
    }
    setSending(true);
    try {
      const mime = a.mimeType ?? (isVideo ? 'video/mp4' : 'image/jpeg');
      const form = new FormData();
      form.append('file', { uri: a.uri, name: `${isVideo ? 'video' : 'foto'}.${mime.split('/')[1] ?? 'jpg'}`, type: mime } as unknown as Blob);
      const r = await api.post<{ message: Message }>(`/api/conversations/${convId}/media`, form);
      addMessage(r.message);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VIP_REQUIRED') router.push('/vip');
      else Alert.alert('Gagal mengirim', errorMessage(e));
    } finally {
      setSending(false);
    }
  };

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const r = await api.post<{ message: Message; settled?: { messageIds: number[] } | null }>(
        `/api/conversations/${convId}/messages`,
        { body }
      );
      addMessage(r.message);
      if (isUser) refreshMe(); // kartu gratis & saldo
      // Host membalas: pesan user yang ditahan sekarang sudah dibayar
      if (r.settled?.messageIds?.length) setStatus(r.settled.messageIds, 'paid');
      setText('');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'INSUFFICIENT_COINS') {
        Alert.alert('Koin tidak cukup', `Kirim pesan butuh ${number(price)} koin.`, [
          { text: 'Nanti', style: 'cancel' },
          { text: 'Top up', onPress: () => router.push('/topup') },
        ]);
      } else if (e instanceof ApiError && (e.code === 'CONTACT_BLOCKED' || e.code === 'WAIT_FOR_REPLY' || e.code === 'BLOCKED')) {
        Alert.alert(e.code === 'WAIT_FOR_REPLY' ? 'Tunggu balasan dulu' : 'Pesan tidak terkirim', e.message);
      } else {
        Alert.alert('Gagal mengirim', errorMessage(e));
      }
    } finally {
      setSending(false);
    }
  };

  const [reqGift, setReqGift] = useState<{ giftId: number; requestId: number } | null>(null);
  const openGift = () => {
    setReqGift(null);
    setGiftOpen(true);
  };
  // Pengguna mengetuk permintaan gift dari host: buka panel gift dengan gift itu sudah terpilih
  const openRequest = (m: Message) => {
    if (!m.gift || m.giftRequest === 'done') return;
    setReqGift({ giftId: m.gift.id, requestId: m.id });
    setGiftOpen(true);
  };
  const getConvId = useCallback(async () => convId, [convId]);
  const onGiftSent = useCallback(
    (r: { message: Message; systemMessage?: Message | null; requestId?: number | null }) => {
      addMessage(r.message);
      if (r.requestId) setMessages((cur) => cur.map((x) => (x.id === r.requestId ? { ...x, giftRequest: 'done' } : x)));
      if (r.systemMessage) addMessage(r.systemMessage);
      loadWa();
    },
    [addMessage, loadWa]
  );

  // Host: koin yang menunggu dibalas
  const heldForHost = useMemo(
    () => (!isUser ? messages.filter((m) => m.paymentStatus === 'held').reduce((s, m) => s + m.price, 0) : 0),
    [messages, isUser]
  );

  if (loading || !conv) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, justifyContent: 'center' }}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  const peer = conv.peer;
  const status = typing ? 'sedang mengetik…' : lastSeen(peer?.lastSeenAt, peer?.online);

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior="padding" enabled={kbShown}>
      <DarkStatus />
      {/* Header */}
      <View style={[s.header, { paddingTop: insets.top + 6 }]}>
        <Pressable hitSlop={10} onPress={() => router.back()} style={s.headerBtn}>
          <Ionicons name="chevron-back" size={26} color={colors.text} />
        </Pressable>
        <Pressable
          style={s.peer}
          disabled={!isUser || !peer}
          onPress={() => peer && router.push({ pathname: '/host/[id]', params: { id: String(peer.id) } })}
        >
          <View>
            <Avatar uri={peer?.avatarUrl} name={peer?.displayName} size={40} />
            {peer?.online ? <View style={s.onlineDot} /> : null}
          </View>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text style={s.peerName} numberOfLines={1}>
                {peer?.displayName ?? 'Chat'}
              </Text>
              {peer?.verified ? <Verified size={15} /> : null}
            </View>
            <Text style={[s.peerStatus, typing && { color: colors.primary }]} numberOfLines={1}>
              {status}
            </Text>
          </View>
        </Pressable>
        {peer ? <SafetyMenu light={colors.dark} userId={peer.id} name={peer.displayName} conversationId={convId} onBlocked={() => router.back()} /> : null}
      </View>

      {/* Bar WhatsApp (user) */}
      {isUser && wa?.enabled ? <WaBar wa={wa} onGift={openGift} /> : null}

      {/* Host: pengingat penghasilan */}
      {!isUser && heldForHost > 0 ? (
        <View style={s.hostHint}>
          <Diamond size={16} />
          <Text style={s.hostHintText}>Balas sekarang untuk menerima bagian dari {number(heldForHost)} koin</Text>
        </View>
      ) : null}
      {!isUser && heldForHost === 0 ? (
        <View style={s.hostHint}>
          <Ionicons name="gift-outline" size={16} color={colors.primary} />
          <Text style={s.hostHintText}>Pesanmu gratis. Koin masuk saat kamu membalas pesan dari pengguna.</Text>
        </View>
      ) : null}

      {/* Pesan */}
      <FlatList
        style={{ flex: 1 }}
        data={messages}
        inverted
        keyExtractor={(m) => String(m.id)}
        contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 12 }}
        onEndReached={loadOlder}
        onEndReachedThreshold={0.3}
        ListFooterComponent={loadingMore ? <ActivityIndicator color={colors.primary} style={{ marginVertical: 12 }} /> : null}
        ListEmptyComponent={
          <View style={s.empty}>
            <Text style={s.emptyText}>
              {isUser ? `Sapa ${peer?.displayName ?? 'host'} sekarang 👋` : 'Belum ada pesan'}
            </Text>
          </View>
        }
        renderItem={({ item, index }) => {
          const prev = messages[index + 1];
          const showDate = !prev || new Date(prev.createdAt).toDateString() !== new Date(item.createdAt).toDateString();
          return (
            <View>
              {showDate ? <DateLabel iso={item.createdAt} /> : null}
              <Bubble message={item} mine={item.senderId === myId} showPayment={isUser} hostView={!isUser} unlockingId={unlocking} onUnlock={unlockMedia} onFulfill={openRequest} />
            </View>
          );
        }}
      />

      {/* Info tarif (user) */}
      {isUser && price > 0 ? (
        (user?.membership?.freeCardsLeft ?? 0) > 0 || (user?.membership?.checkinCards ?? 0) > 0 ? (
          <View style={s.priceRow}>
            <Ionicons name="ticket-outline" size={14} color="#D9801A" />
            <Text style={s.priceText}>
              {(user?.membership?.freeCardsLeft ?? 0) > 0
                ? `Kartu pesan gratis VIP: sisa ${user?.membership?.freeCardsLeft} hari ini`
                : `Pesan gratis check-in: sisa ${user?.membership?.checkinCards}`}
              {' · tidak memotong koin'}
            </Text>
            <Text style={s.balance}>Saldo {compact(user?.coins ?? 0)}</Text>
          </View>
        ) : (
          <View style={s.priceRow}>
            <Coin size={13} />
            <Text style={s.priceText}>
              {number(price)} koin/pesan · dikembalikan jika tidak dibalas dalam 24 jam
            </Text>
            <Text style={s.balance}>Saldo {compact(user?.coins ?? 0)}</Text>
          </View>
        )
      ) : null}

      {/* Kolom tulis */}
      <View style={[s.composer, { paddingBottom: emojiOpen || kbShown ? 8 : insets.bottom + 8 }]}>
        {isUser ? (
          <Pressable onPress={openGift} style={s.giftBtn} hitSlop={6}>
            <Ionicons name="gift" size={22} color="#F59E0B" />
          </Pressable>
        ) : null}
        {!isUser ? (
          <Pressable onPress={openGift} style={s.giftBtn} hitSlop={6}>
            <Ionicons name="gift" size={22} color="#F59E0B" />
          </Pressable>
        ) : null}
        {!isUser ? (
          <Pressable onPress={() => setPrivateOpen(true)} style={s.giftBtn} hitSlop={6}>
            <Ionicons name="lock-closed" size={20} color={colors.primary} />
          </Pressable>
        ) : null}
        {isUser ? (
          <Pressable onPress={pickMedia} style={s.giftBtn} hitSlop={6}>
            <Ionicons name="image" size={22} color={(user?.membership?.vip ?? 0) > 0 ? colors.primary : colors.textDim} />
          </Pressable>
        ) : null}
        <Pressable onPress={toggleEmoji} style={s.giftBtn} hitSlop={6}>
          <Ionicons name={emojiOpen ? 'keypad-outline' : 'happy-outline'} size={24} color={emojiOpen ? colors.primary : colors.textSub} />
        </Pressable>
        <TextInput
          ref={inputRef}
          onFocus={() => setEmojiOpen(false)}
          onSelectionChange={(e) => {
            sel.current = e.nativeEvent.selection;
          }}
          value={text}
          onChangeText={onChangeText}
          placeholder={tr('Tulis pesan…')}
          placeholderTextColor={colors.textDim}
          multiline
          maxLength={1000}
          style={withFont(s.input)}
          selectionColor={colors.primary}
        />
        <Pressable onPress={send} disabled={!text.trim() || sending}>
          <LinearGradient
            colors={gradients.brand}
            style={[s.sendBtn, (!text.trim() || sending) && { opacity: 0.5 }]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
          >
            {sending ? <ActivityIndicator color="#fff" size="small" /> : <Ionicons name="send" size={18} color="#fff" />}
          </LinearGradient>
        </Pressable>
      </View>

      {emojiOpen ? <EmojiPicker onPick={addEmoji} height={260} /> : null}

      {!isUser ? <PrivateMediaSheet visible={privateOpen} onClose={() => setPrivateOpen(false)} onPick={sendPrivate} /> : null}

      <GiftSheet
        visible={giftOpen}
        onClose={() => setGiftOpen(false)}
        getConversationId={getConvId}
        hostName={peer?.displayName}
        onSent={onGiftSent}
        asHost={!isUser}
        preselect={isUser ? reqGift : null}
      />
    </KeyboardAvoidingView>
  );
}

// ---------------------------------------------------------------------------

function WaBar({ wa, onGift }: { wa: WhatsappStatus; onGift: () => void }) {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  if (wa.unlocked && wa.link) {
    return (
      <View style={[s.wa, { backgroundColor: colors.dark ? 'rgba(34,197,94,0.16)' : '#ECFDF5', borderColor: colors.dark ? 'rgba(34,197,94,0.35)' : '#BBF7D0' }]}>
        <Ionicons name="logo-whatsapp" size={22} color="#16A34A" />
        <Text style={[s.waText, { color: colors.dark ? '#86EFAC' : '#14532D' }]}>WhatsApp sudah terbuka 🎉</Text>
        <Pressable onPress={() => Linking.openURL(wa.link!).catch(() => Alert.alert('WhatsApp', wa.number ?? ''))} style={s.waBtn}>
          <Text style={s.waBtnText}>Chat WA</Text>
        </Pressable>
      </View>
    );
  }
  const threshold = wa.threshold ?? 0;
  const progress = threshold > 0 ? Math.min(1, wa.giftTotal / threshold) : 0;
  return (
    <Pressable onPress={onGift} style={s.wa}>
      <Ionicons name="lock-closed" size={18} color="#16A34A" />
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={s.waText}>
          Buka WhatsApp · {compact(wa.giftTotal)}/{compact(threshold)} koin gift
        </Text>
        <View style={s.track}>
          <View style={[s.fill, { width: `${progress * 100}%` }]} />
        </View>
      </View>
      <Ionicons name="gift" size={20} color="#F59E0B" />
    </Pressable>
  );
}

function DateLabel({ iso }: { iso: string }) {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const label =
    d.toDateString() === today.toDateString()
      ? 'Hari ini'
      : d.toDateString() === yesterday.toDateString()
        ? 'Kemarin'
        : d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
  return <Text style={s.date}>{label}</Text>;
}

function Bubble({
  message: m,
  mine,
  showPayment,
  hostView,
  unlockingId,
  onUnlock,
  onFulfill,
}: {
  message: Message;
  mine: boolean;
  showPayment: boolean;
  hostView: boolean;
  unlockingId: number | null;
  onUnlock: (m: Message) => void;
  onFulfill: (m: Message) => void;
}) {
  const colors = usePalette();
  const s = useMemo(() => makeStyles(colors), [colors]);
  if (m.type === 'system') {
    return (
      <View style={s.system}>
        <Text style={s.systemText}>{m.body}</Text>
      </View>
    );
  }

  const payment =
    mine && showPayment && m.type === 'text' && (m.price > 0 || m.freeCard)
      ? {
          held: { icon: 'time-outline' as const, text: `${number(m.price)} koin ditahan`, color: colors.textDim },
          paid: { icon: 'checkmark-done' as const, text: 'Dibalas', color: colors.primary },
          refunded: { icon: 'arrow-undo' as const, text: 'Tidak dibalas · koin dikembalikan', color: colors.online },
          free: m.freeCard ? { icon: 'ticket-outline' as const, text: m.freeSource === 'checkin' ? 'Pesan gratis check-in' : 'Kartu gratis VIP', color: '#D9801A' } : null,
        }[m.paymentStatus]
      : null;

  if (m.type === 'giftreq') {
    const done = m.giftRequest === 'done';
    return (
      <View style={[s.row, mine ? s.rowMine : s.rowTheirs]}>
        <Pressable onPress={() => (!mine && !done ? onFulfill(m) : undefined)} style={s.reqCard}>
          <View style={{ flexShrink: 1 }}>
            <Text style={s.reqText}>🎁 Sayang, bisakah kamu memberiku hadiah?</Text>
            <Text style={[s.reqStatus, done && { color: '#BBF7D0' }]}>
              {done ? (mine ? 'Terkirim ✓' : 'Sudah kamu kirim ✓') : mine ? 'Menunggu...' : 'Ketuk untuk kirim'}
            </Text>
          </View>
          <View style={s.reqIcon}>
            <GiftIcon icon={m.gift?.icon} imageUrl={m.gift?.imageUrl} size={46} />
          </View>
        </Pressable>
        <Text style={[s.meta, mine && { textAlign: 'right' }]}>{time(m.createdAt)}</Text>
      </View>
    );
  }

  if (m.type === 'gift') {
    return (
      <View style={[s.row, mine ? s.rowMine : s.rowTheirs]}>
        <LinearGradient colors={colors.dark ? ['#4A2A6E', '#6B2C6B'] : ['#FFF1DB', '#FFE4F1']} style={s.giftCard}>
          <GiftIcon icon={m.gift?.icon} imageUrl={m.gift?.imageUrl} size={42} />
          <View>
            <Text style={s.giftName}>
              {m.gift?.name ?? 'Gift'} x{m.gift?.count ?? 1}
            </Text>
            {hostView ? (
              m.hostIncome != null ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <Diamond size={14} />
                  <Text style={s.giftPrice}>{number(m.hostIncome)}</Text>
                </View>
              ) : null
            ) : (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Coin size={12} />
                <Text style={s.giftPrice}>{number(m.price)}</Text>
              </View>
            )}
          </View>
        </LinearGradient>
        <Text style={[s.meta, mine && { textAlign: 'right' }]}>{time(m.createdAt)}</Text>
      </View>
    );
  }

  if (m.mediaPrivate && m.mediaReview === 'rejected') {
    return (
      <View style={[s.row, mine ? s.rowMine : s.rowTheirs]}>
        <View style={s.rejectedBox}>
          <Ionicons name="close-circle" size={18} color={colors.danger} />
          <Text style={s.rejectedText}>
            {m.type === 'video' ? 'Video privat dihapus admin' : 'Foto privat dihapus admin'}
            {m.mediaReviewReason ? `: ${m.mediaReviewReason}` : ''}
          </Text>
        </View>
        <Text style={[s.meta, mine && { textAlign: 'right' }]}>{time(m.createdAt)}</Text>
      </View>
    );
  }

  if ((m.type === 'image' || m.type === 'video') && m.mediaUrl) {
    return (
      <View style={[s.row, mine ? s.rowMine : s.rowTheirs]}>
        {m.mediaPrivate && !hostView && !m.mediaUnlocked ? (
          <LockedMedia type={m.type} price={m.mediaPrice ?? 0} busy={unlockingId === m.id} onUnlock={() => onUnlock(m)} />
        ) : (
          <MediaBubble type={m.type} url={m.mediaUrl} />
        )}
        {m.mediaPrivate ? (
          <Text style={[s.meta, mine && { textAlign: 'right' }]}>
            🔒 {hostView ? ((m.mediaPrice ?? 0) > 0 ? `${number(m.mediaPrice ?? 0)} koin · ${m.mediaUnlocked ? 'dibuka ✓' : 'belum dibuka'}` : 'gratis') : m.mediaUnlocked ? 'dibuka' : 'privat'} · {time(m.createdAt)}
          </Text>
        ) : (
          <Text style={[s.meta, mine && { textAlign: 'right' }]}>{time(m.createdAt)}</Text>
        )}
      </View>
    );
  }

  return (
    <View style={[s.row, mine ? s.rowMine : s.rowTheirs]}>
      {mine ? (
        <LinearGradient colors={gradients.brand} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[s.bubble, s.bubbleMine]}>
          <RawText style={[s.bubbleText, { color: '#fff' }]}>{m.body}</RawText>
        </LinearGradient>
      ) : (
        <View style={[s.bubble, s.bubbleTheirs]}>
          <RawText style={s.bubbleText}>{m.body}</RawText>
          {m.type === 'text' && m.body ? <TranslateLink text={m.body} /> : null}
        </View>
      )}
      <View style={[s.metaRow, mine && { justifyContent: 'flex-end' }]}>
        {payment ? (
          <>
            <Ionicons name={payment.icon} size={12} color={payment.color} />
            <Text style={[s.meta, { color: payment.color }]}>{payment.text} · </Text>
          </>
        ) : null}
        <Text style={s.meta}>{time(m.createdAt)}</Text>
      </View>
    </View>
  );
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    paddingBottom: 8,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderColor: colors.border,
  },
  headerBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  peer: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  peerName: { fontSize: 16, fontWeight: '800', color: colors.text, flexShrink: 1 },
  peerStatus: { fontSize: 12, color: colors.textSub },
  onlineDot: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 11,
    height: 11,
    borderRadius: 6,
    backgroundColor: colors.online,
    borderWidth: 2,
    borderColor: colors.surface,
  },
  wa: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    margin: 10,
    marginBottom: 0,
    padding: 10,
    borderRadius: radius.md,
    backgroundColor: colors.dark ? 'rgba(34,197,94,0.14)' : '#F0FDF4',
    borderWidth: 1,
    borderColor: colors.dark ? 'rgba(34,197,94,0.35)' : '#DCFCE7',
  },
  waText: { flex: 1, color: colors.dark ? '#86EFAC' : '#166534', fontWeight: '700', fontSize: 13 },
  waBtn: { backgroundColor: '#16A34A', paddingHorizontal: 14, height: 32, borderRadius: radius.pill, justifyContent: 'center' },
  waBtnText: { color: '#fff', fontWeight: '800' },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.dark ? 'rgba(34,197,94,0.25)' : '#DCFCE7', overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3, backgroundColor: '#22C55E' },
  hostHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    margin: 10,
    marginBottom: 0,
    padding: 10,
    borderRadius: radius.md,
    backgroundColor: '#F3E8FF',
  },
  hostHintText: { flex: 1, color: colors.primaryDark, fontWeight: '700', fontSize: 13 },
  // Daftar terbalik: di web tulisan kosong ikut terbalik, di Android tidak
  empty: { alignItems: 'center', paddingVertical: 40, ...(Platform.OS === 'web' ? { transform: [{ scaleY: -1 }] } : null) },
  emptyText: { color: colors.textSub, fontSize: 15, fontWeight: '600' },
  date: { alignSelf: 'center', color: colors.textDim, fontSize: 12, fontWeight: '700', marginVertical: 10 },
  system: { alignSelf: 'center', backgroundColor: colors.dark ? 'rgba(34,197,94,0.16)' : '#ECFDF5', paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.pill, marginVertical: 8 },
  systemText: { color: colors.dark ? '#86EFAC' : '#15803D', fontWeight: '700', fontSize: 13, textAlign: 'center' },
  row: { marginVertical: 3, maxWidth: '80%' },
  rowMine: { alignSelf: 'flex-end' },
  rowTheirs: { alignSelf: 'flex-start' },
  bubble: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 20 },
  bubbleMine: { borderBottomRightRadius: 6 },
  bubbleTheirs: { backgroundColor: colors.surface, borderBottomLeftRadius: 6, borderWidth: 1, borderColor: colors.border },
  rejectedBox: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '80%', backgroundColor: '#FEE2E2', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 9 },
  rejectedText: { flexShrink: 1, color: '#B91C1C', fontSize: 13, fontWeight: '500' },
  bubbleText: { color: colors.text, fontSize: 15, lineHeight: 21 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 3, marginTop: 3, paddingHorizontal: 4 },
  meta: { color: colors.textDim, fontSize: 11 },
  giftCard: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 20 },
  reqCard: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 20, maxWidth: '86%', backgroundColor: colors.primary },
  reqText: { fontWeight: '700', fontSize: 14, color: '#fff' },
  reqStatus: { marginTop: 6, fontWeight: '700', fontSize: 13, color: '#FDE047' },
  reqIcon: { width: 62, height: 62, borderRadius: 14, backgroundColor: 'rgba(40,20,80,0.18)', alignItems: 'center', justifyContent: 'center' },
  giftName: { color: colors.text, fontWeight: '800', fontSize: 15 },
  giftPrice: { color: colors.textSub, fontWeight: '700', fontSize: 12 },
  priceRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 6, backgroundColor: colors.surfaceAlt },
  priceText: { flex: 1, color: colors.textSub, fontSize: 11 },
  balance: { color: colors.text, fontWeight: '800', fontSize: 11 },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: 10,
    paddingTop: 8,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderColor: colors.border,
  },
  giftBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.dark ? 'rgba(245,158,11,0.18)' : '#FFF1DB', alignItems: 'center', justifyContent: 'center' },
  input: {
    flex: 1,
    minHeight: 42,
    maxHeight: 120,
    borderRadius: 21,
    backgroundColor: colors.bg,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 10,
    color: colors.text,
    fontSize: 15,
  },
  sendBtn: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
});
