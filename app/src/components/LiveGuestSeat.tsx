import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Animated, Dimensions, Modal, PanResponder, PermissionsAndroid, Platform, Pressable, ScrollView, StyleSheet, View, type DimensionValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@/components/I18nText';
import { Avatar } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { lkGuestMic, lkVoiceMode } from '@/lib/livekitLive';
import { onRealtime } from '@/lib/realtime';

/**
 * Kursi tamu suara (1 kursi) di room live LiveKit. Penonton minta naik, host menerima / menolak, membisukan, atau
 * menurunkan tamu. Tamu hanya mengirim suara (izin mikrofon diatur server LiveKit). Gratis.
 */
export interface GuestSeat {
  id: number;
  username: string;
  displayName: string;
  avatarUrl?: string | null;
  muted: boolean;
}
type GuestUser = Omit<GuestSeat, 'muted'> & { requestedAt?: string };

/** Kursi saat ini: nilai awal dari detail siaran, diperbarui lewat event live:guest. */
export function useGuestSeat(liveId: number | null, initial: GuestSeat | null | undefined) {
  const [guest, setGuest] = useState<GuestSeat | null>(initial ?? null);
  useEffect(() => setGuest(initial ?? null), [liveId, initial]);
  useEffect(() => {
    if (!liveId) return;
    return onRealtime<{ id: number; guest: GuestSeat | null }>('live:guest', (e) => {
      if (Number(e.id) === liveId) setGuest(e.guest);
    });
  }, [liveId]);
  return [guest, setGuest] as const;
}

async function micPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  try {
    const r = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
    return r === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
}

// Posisi geseran diingat selama app terbuka (dipakai lagi saat masuk room lain)
const dragPos = { x: 0, y: 0 };

/** Bungkus kursi tamu yang bisa digeser: tekan lalu geser; ketukan biasa tetap membuka kursi. */
function DraggableSeat({ bottom, hidden, children }: { bottom: DimensionValue; hidden?: boolean; children: ReactNode }) {
  const pos = useRef(new Animated.ValueXY({ x: dragPos.x, y: dragPos.y })).current;
  const start = useRef({ x: 0, y: 0 });
  const pan = useRef(
    PanResponder.create({
      // Baru dianggap geser setelah jari bergerak > 6px, supaya ketukan tetap sampai ke tombol
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 6 || Math.abs(g.dy) > 6,
      onMoveShouldSetPanResponderCapture: (_, g) => Math.abs(g.dx) > 6 || Math.abs(g.dy) > 6,
      onPanResponderGrant: () => {
        start.current = { x: dragPos.x, y: dragPos.y };
      },
      onPanResponderMove: (_, g) => {
        const { width, height } = Dimensions.get('window');
        const x = Math.min(0, Math.max(-(width - 80), start.current.x + g.dx));
        const y = Math.max(-height * 0.5, Math.min(height * 0.35, start.current.y + g.dy));
        pos.setValue({ x, y });
        dragPos.x = x;
        dragPos.y = y;
      },
      onPanResponderTerminationRequest: () => false,
    })
  ).current;
  return (
    <Animated.View
      {...pan.panHandlers}
      style={[s.wrap, { bottom, transform: pos.getTranslateTransform() }, hidden && { display: 'none' }]}
    >
      {children}
    </Animated.View>
  );
}

function SeatBubble({ guest, label, badge, pending, onPress }: { guest: GuestSeat | null; label: string; badge?: number; pending?: boolean; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={6} style={s.seat}>
      <View style={[s.ring, guest && !guest.muted && s.ringOn]}>
        {guest ? (
          <Avatar uri={guest.avatarUrl} name={guest.displayName} size={40} />
        ) : (
          <View style={s.empty}>{pending ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="mic" size={18} color="#fff" />}</View>
        )}
        {guest ? (
          <View style={[s.micDot, guest.muted && { backgroundColor: '#EF4444' }]}>
            <Ionicons name={guest.muted ? 'mic-off' : 'mic'} size={10} color="#fff" />
          </View>
        ) : null}
        {badge ? (
          <View style={s.badge}>
            <Text style={s.badgeText}>{badge > 99 ? '99+' : badge}</Text>
          </View>
        ) : null}
      </View>
      <Text style={s.seatName} numberOfLines={1}>
        {guest ? guest.displayName : label}
      </Text>
    </Pressable>
  );
}

/** Penonton: kursi tamu di kanan tengah layar (bisa digeser). Kosong = ketuk untuk minta naik; tamu = ketuk untuk turun. */
export function ViewerGuestSeat({ liveId, initial, myId, bottom, hidden }: { liveId: number; initial: GuestSeat | null | undefined; myId?: number; bottom: DimensionValue; hidden?: boolean }) {
  const [guest] = useGuestSeat(liveId, initial);
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const isMe = !!guest && !!myId && guest.id === myId;
  const state = useRef({ pending, isMe });
  state.current = { pending, isMe };

  // Diterima / ditolak / diturunkan host
  useEffect(
    () =>
      onRealtime<{ id: number; accepted?: boolean; rejected?: boolean; removed?: boolean }>('live:guestyou', (e) => {
        if (Number(e.id) !== liveId) return;
        setPending(false);
        if (e.rejected) Alert.alert('Kursi tamu', 'Host belum menerima permintaanmu.');
        if (e.removed) Alert.alert('Kursi tamu', 'Kamu diturunkan dari kursi tamu oleh host.');
      }),
    [liveId]
  );
  useEffect(() => {
    if (isMe) setPending(false);
  }, [isMe]);

  // Mikrofon tamu: menyala saat di kursi dan tidak dibisukan host
  const micOn = isMe && !guest?.muted;
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (micOn) {
        if (!(await micPermission())) {
          if (!cancelled) Alert.alert('Izin mikrofon', 'Izinkan mikrofon supaya suaramu terdengar di kursi tamu.');
          return;
        }
        if (!cancelled) await lkGuestMic(true);
      } else {
        await lkGuestMic(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [micOn]);

  // Keluar dari room: lepaskan kursi / batalkan permintaan
  useEffect(
    () => () => {
      lkGuestMic(false);
      lkVoiceMode(false);
      if (state.current.pending || state.current.isMe) api.post(`/api/live/${liveId}/guest/leave`, {}).catch(() => {});
    },
    [liveId]
  );

  const press = useCallback(async () => {
    if (busy) return;
    if (guest && !isMe) return; // kursi diisi orang lain
    if (isMe) {
      Alert.alert('Turun dari kursi?', 'Mikrofonmu akan dimatikan.', [
        { text: 'Batal', style: 'cancel' },
        { text: 'Turun', style: 'destructive', onPress: () => api.post(`/api/live/${liveId}/guest/leave`, {}).catch((e) => Alert.alert('Gagal', errorMessage(e))) },
      ]);
      return;
    }
    setBusy(true);
    try {
      if (pending) {
        await api.del(`/api/live/${liveId}/guest/request`);
        setPending(false);
      } else {
        if (!(await micPermission())) {
          Alert.alert('Izin mikrofon', 'Izinkan mikrofon dulu untuk naik kursi tamu.');
          return;
        }
        await api.post(`/api/live/${liveId}/guest/request`, {});
        setPending(true);
      }
    } catch (e) {
      Alert.alert('Kursi tamu', errorMessage(e));
    } finally {
      setBusy(false);
    }
  }, [busy, guest, isMe, liveId, pending]);

  return (
    <DraggableSeat bottom={bottom} hidden={hidden}>
      <SeatBubble guest={guest} pending={pending} label={pending ? 'Menunggu…' : 'Naik kursi'} onPress={press} />
    </DraggableSeat>
  );
}

/** Host: kursi tamu + daftar permintaan (badge jumlah). */
export function HostGuestSeat({ liveId, bottom, hidden }: { liveId: number; bottom: DimensionValue; hidden?: boolean }) {
  const insets = useSafeAreaInsets();
  const [guest, setGuest] = useGuestSeat(liveId, null);
  const [items, setItems] = useState<GuestUser[]>([]);
  const [pendingN, setPendingN] = useState(0);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api.get<{ guest: GuestSeat | null; items: GuestUser[] }>(`/api/live/${liveId}/guest/requests`);
      setGuest(r.guest);
      setItems(r.items);
      setPendingN(r.items.length);
    } catch {
      /* abaikan */
    }
  }, [liveId, setGuest]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(
    () =>
      onRealtime<{ id: number; pending: number }>('live:guestreq', (e) => {
        if (Number(e.id) !== liveId) return;
        setPendingN(e.pending);
        load();
      }),
    [liveId, load]
  );
  // Ada tamu: audio host memakai mode komunikasi (peredam gema)
  useEffect(() => {
    lkVoiceMode(!!guest);
  }, [guest]);
  useEffect(() => () => void lkVoiceMode(false), []);

  const act = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (e) {
      Alert.alert('Kursi tamu', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <DraggableSeat bottom={bottom} hidden={hidden}>
        <SeatBubble guest={guest} badge={pendingN} label={pendingN ? 'Permintaan' : 'Kursi tamu'} onPress={() => (load(), setOpen(true))} />
      </DraggableSeat>
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)} statusBarTranslucent>
        <Pressable style={{ flex: 1 }} onPress={() => setOpen(false)} />
        <View style={[s.sheet, { paddingBottom: insets.bottom + 14 }]}>
          <Text style={s.title}>Kursi tamu suara</Text>
          {guest ? (
            <View style={s.row}>
              <Avatar uri={guest.avatarUrl} name={guest.displayName} size={40} />
              <View style={{ flex: 1 }}>
                <Text style={s.name}>{guest.displayName}</Text>
                <Text style={s.sub}>{guest.muted ? 'Dibisukan' : 'Sedang di kursi'}</Text>
              </View>
              <Pressable disabled={busy} onPress={() => act(() => api.post(`/api/live/${liveId}/guest/mute`, { muted: !guest.muted }))} style={s.btn}>
                <Ionicons name={guest.muted ? 'mic' : 'mic-off'} size={16} color="#fff" />
              </Pressable>
              <Pressable disabled={busy} onPress={() => act(() => api.post(`/api/live/${liveId}/guest/leave`, {}))} style={[s.btn, s.btnBad]}>
                <Text style={s.btnText}>Turunkan</Text>
              </Pressable>
            </View>
          ) : (
            <Text style={s.sub}>Kursi kosong. Terima permintaan penonton di bawah.</Text>
          )}
          <Text style={[s.title, { marginTop: 14 }]}>Permintaan ({items.length})</Text>
          <ScrollView style={{ maxHeight: 320 }}>
            {items.length ? (
              items.map((u) => (
                <View key={u.id} style={s.row}>
                  <Avatar uri={u.avatarUrl} name={u.displayName} size={36} />
                  <Text style={[s.name, { flex: 1 }]} numberOfLines={1}>
                    {u.displayName}
                  </Text>
                  <Pressable disabled={busy} onPress={() => act(() => api.post(`/api/live/${liveId}/guest/reject`, { userId: u.id }))} style={s.btn}>
                    <Text style={s.btnText}>Tolak</Text>
                  </Pressable>
                  <Pressable disabled={busy || !!guest} onPress={() => act(() => api.post(`/api/live/${liveId}/guest/accept`, { userId: u.id }))} style={[s.btn, s.btnOk, !!guest && { opacity: 0.4 }]}>
                    <Text style={s.btnText}>Terima</Text>
                  </Pressable>
                </View>
              ))
            ) : (
              <Text style={s.sub}>Belum ada permintaan.</Text>
            )}
          </ScrollView>
          {guest && items.length ? <Text style={[s.sub, { marginTop: 6 }]}>Turunkan tamu sekarang dulu untuk menerima yang lain.</Text> : null}
        </View>
      </Modal>
    </>
  );
}

const s = StyleSheet.create({
  wrap: { position: 'absolute', right: 10, zIndex: 25, alignItems: 'center' },
  seat: { alignItems: 'center', width: 64 },
  ring: { width: 46, height: 46, borderRadius: 23, borderWidth: 2, borderColor: 'rgba(255,255,255,0.35)', alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)' },
  ringOn: { borderColor: '#A78BFA' },
  empty: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(139,92,246,0.55)' },
  micDot: { position: 'absolute', right: -3, bottom: -3, width: 18, height: 18, borderRadius: 9, backgroundColor: '#8B5CF6', alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: '#fff' },
  badge: { position: 'absolute', top: -4, right: -6, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: '#EF4444', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: '600' },
  seatName: { color: '#fff', fontSize: 10, marginTop: 3, textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 3, maxWidth: 64 },
  sheet: { backgroundColor: '#211B35', borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingTop: 14, paddingHorizontal: 16 },
  title: { color: '#fff', fontSize: 14, fontWeight: '600', marginBottom: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  name: { color: '#fff', fontSize: 13, fontWeight: '500' },
  sub: { color: 'rgba(229,224,245,0.7)', fontSize: 12 },
  btn: { height: 32, minWidth: 32, paddingHorizontal: 12, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  btnOk: { backgroundColor: '#8B5CF6' },
  btnBad: { backgroundColor: 'rgba(239,68,68,0.85)' },
  btnText: { color: '#fff', fontSize: 12, fontWeight: '500' },
});
