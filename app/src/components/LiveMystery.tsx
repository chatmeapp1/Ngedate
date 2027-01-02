import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Animated, Modal, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '@/components/I18nText';
import { api } from '@/lib/api';
import { number } from '@/lib/format';
import { onRealtime } from '@/lib/realtime';
import type { LiveMystery } from '@/lib/types';

const errText = (e: unknown, fb: string) => (e instanceof Error ? e.message : fb);

/** Faktor pixel video host per tahap (0-4); tahap 5 = terbuka penuh. */
const PIXEL = [90, 60, 36, 20, 10];
export const mysteryPixel = (m?: LiveMystery | null) => (m && !m.revealed ? PIXEL[Math.max(0, Math.min(PIXEL.length - 1, m.stage))] : 0);

/** Tulisan besar di tengah layar saat tahap naik / misteri terbuka (semua orang di room). */
function StageToast({ liveId }: { liveId: number }) {
  const [msg, setMsg] = useState<{ title: string; sub?: string } | null>(null);
  const op = useRef(new Animated.Value(0)).current;
  const last = useRef<number | null>(null);
  useEffect(
    () =>
      onRealtime<LiveMystery & { id: number; host: { displayName: string } | null; top: { displayName: string } | null }>('live:mystery', (e) => {
        if (e.id !== liveId) return;
        const prev = last.current;
        last.current = e.revealed ? 99 : e.stage;
        let m: { title: string; sub?: string } | null = null;
        if (e.revealed && e.host) m = { title: '🎉 Misteri terbuka!', sub: `Ini dia ${e.host.displayName}${e.top ? `\n👑 Pembuka Misteri: ${e.top.displayName}` : ''}` };
        else if (prev === null && e.progress === 0) m = { title: '🎭 Host Misteri', sub: 'Kirim gift bersama untuk membuka wajah host' };
        else if (prev !== null && e.stage > prev && e.stage > 0) m = { title: `🎭 Terbuka ${e.stage * 20}%!` };
        if (!m) return;
        setMsg(m);
        op.setValue(0);
        Animated.sequence([
          Animated.timing(op, { toValue: 1, duration: 250, useNativeDriver: true }),
          Animated.delay(e.revealed ? 3500 : 2000),
          Animated.timing(op, { toValue: 0, duration: 400, useNativeDriver: true }),
        ]).start(() => setMsg(null));
      }),
    [liveId, op]
  );
  if (!msg) return null;
  return (
    <Animated.View pointerEvents="none" style={[s.toast, { opacity: op, transform: [{ scale: op.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1] }) }] }]}>
      <Text style={s.toastTitle}>{msg.title}</Text>
      {msg.sub ? <Text style={s.toastSub}>{msg.sub}</Text> : null}
    </Animated.View>
  );
}

/** Penonton: bar "Buka Misteri" (ketuk = buka panel gift) + tulisan tahap. */
export function LiveMysteryViewer({ liveId, mystery, top, onGift }: { liveId: number; mystery?: LiveMystery | null; top: number; onGift: () => void }) {
  return (
    <>
      <StageToast liveId={liveId} />
      {mystery && !mystery.revealed ? (
        <Pressable onPress={onGift} style={[s.bar, { top }]}>
          <Text style={s.barTitle}>🎭 Buka Misteri {Math.min(100, Math.floor((mystery.progress / mystery.target) * 100))}%</Text>
          <View style={s.track}>
            <View style={[s.fill, { width: `${Math.max(3, Math.min(100, (mystery.progress / mystery.target) * 100))}%` }]} />
            {[1, 2, 3, 4].map((i) => (
              <View key={i} style={[s.tick, { left: `${i * 20}%` }]} />
            ))}
          </View>
          <Text style={s.barSub}>
            {number(mystery.progress)} / {number(mystery.target)} · Kirim gift ›
          </Text>
        </Pressable>
      ) : null}
    </>
  );
}

/** Host: tombol 🎭 untuk memulai misteri (sekali per siaran), melihat progres, atau membuka lebih awal. */
export function LiveMysteryHost({ liveId, top }: { liveId: number; top: number }) {
  const [m, setM] = useState<LiveMystery | null>(null);
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .get<{ mystery?: LiveMystery | null }>(`/api/live/${liveId}`)
      .then((d) => setM(d.mystery ?? null))
      .catch(() => {});
    return onRealtime<LiveMystery & { id: number }>('live:mystery', (e) => {
      if (e.id !== liveId) return;
      setM({ target: e.target, progress: e.progress, stage: e.stage, stages: e.stages, revealed: e.revealed });
    });
  }, [liveId]);

  const start = async () => {
    const t = Number(target.replace(/\D/g, ''));
    if (!t) return Alert.alert('Host Misteri', 'Isi target koin dulu');
    setBusy(true);
    try {
      setM(await api.post<LiveMystery>(`/api/live/${liveId}/mystery`, { target: t }));
      setOpen(false);
    } catch (e) {
      Alert.alert('Host Misteri', errText(e, 'Gagal memulai'));
    } finally {
      setBusy(false);
    }
  };
  const reveal = () =>
    Alert.alert('Buka sekarang?', 'Wajah dan namamu langsung terlihat oleh semua penonton.', [
      { text: 'Batal', style: 'cancel' },
      {
        text: 'Buka',
        onPress: async () => {
          try {
            setM(await api.post<LiveMystery>(`/api/live/${liveId}/mystery/reveal`));
            setOpen(false);
          } catch (e) {
            Alert.alert('Host Misteri', errText(e, 'Gagal membuka'));
          }
        },
      },
    ]);

  // Sudah terbuka: tombol tidak perlu tampil lagi (satu misteri per siaran)
  if (m?.revealed) return null;
  const pct = m ? Math.min(100, Math.floor((m.progress / m.target) * 100)) : 0;
  return (
    <>
      <Pressable onPress={() => setOpen(true)} style={[s.fab, { top }, m ? s.fabOn : null]} hitSlop={6}>
        <Text style={{ fontSize: 20 }}>🎭</Text>
        {m ? <Text style={s.fabTag}>{pct}%</Text> : null}
      </Pressable>
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)} statusBarTranslucent>
        <Pressable style={s.backdrop} onPress={() => setOpen(false)} />
        <View style={s.sheet}>
          <Text style={s.title}>🎭 Host Misteri</Text>
          {m ? (
            <>
              <Text style={s.p}>Penonton melihat wajahmu dipixel dan namamu disembunyikan. Wajah terbuka bertahap setiap 20% target.</Text>
              <View style={[s.track, { height: 10, marginTop: 6 }]}>
                <View style={[s.fill, { width: `${Math.max(3, pct)}%` }]} />
              </View>
              <Text style={s.p}>
                {number(m.progress)} / {number(m.target)} koin · tahap {m.stage}/5
              </Text>
              <Pressable onPress={reveal} style={[s.btn, { backgroundColor: 'rgba(255,255,255,0.14)' }]}>
                <Text style={s.btnText}>Buka sekarang</Text>
              </Pressable>
            </>
          ) : (
            <>
              <Text style={s.p}>
                Wajahmu dipixel dan namamu disembunyikan untuk penonton (kamu tetap melihat kameramu dengan jelas, suara tetap terdengar). Semua gift penonton menambah progres, dan wajah terbuka bertahap 20% → 100%.
              </Text>
              <Text style={s.p}>Hanya bisa sekali per siaran, dan tidak bisa Battle PK sampai terbuka.</Text>
              <TextInput value={target} onChangeText={setTarget} placeholder="Target koin, mis. 100000" placeholderTextColor="rgba(255,255,255,0.4)" keyboardType="number-pad" style={s.input} />
              <Pressable onPress={start} disabled={busy} style={s.btn}>
                {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>Mulai misteri</Text>}
              </Pressable>
            </>
          )}
        </View>
      </Modal>
    </>
  );
}

const s = StyleSheet.create({
  bar: { position: 'absolute', right: 8, width: 150, backgroundColor: 'rgba(59,10,110,0.78)', borderRadius: 12, paddingHorizontal: 9, paddingVertical: 7, gap: 4, borderWidth: 1, borderColor: 'rgba(216,180,254,0.6)' },
  barTitle: { color: '#fff', fontSize: 12, fontWeight: '600' },
  barSub: { color: 'rgba(255,255,255,0.75)', fontSize: 10 },
  track: { height: 7, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.2)', overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 4, backgroundColor: '#E879F9' },
  tick: { position: 'absolute', top: 0, bottom: 0, width: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
  toast: { position: 'absolute', left: 24, right: 24, top: '34%', alignItems: 'center', backgroundColor: 'rgba(30,6,60,0.82)', borderRadius: 18, paddingVertical: 16, paddingHorizontal: 14, borderWidth: 1, borderColor: 'rgba(232,121,249,0.7)' },
  toastTitle: { color: '#fff', fontSize: 24, fontWeight: '700', textAlign: 'center' },
  toastSub: { color: 'rgba(255,255,255,0.9)', fontSize: 14, marginTop: 6, textAlign: 'center' },
  fab: { position: 'absolute', right: 14, width: 38, height: 38, borderRadius: 19, zIndex: 30, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' },
  fabOn: { backgroundColor: 'rgba(124,58,237,0.85)' },
  fabTag: { position: 'absolute', bottom: -12, color: '#fff', fontSize: 10, fontWeight: '700', backgroundColor: '#7C3AED', borderRadius: 6, paddingHorizontal: 4, overflow: 'hidden' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { backgroundColor: '#1A1030', padding: 18, paddingBottom: 34, borderTopLeftRadius: 18, borderTopRightRadius: 18, gap: 10 },
  title: { color: '#fff', fontSize: 17, fontWeight: '700' },
  p: { color: 'rgba(255,255,255,0.8)', fontSize: 13, lineHeight: 19 },
  input: { backgroundColor: 'rgba(255,255,255,0.08)', color: '#fff', borderRadius: 10, paddingHorizontal: 12, height: 44, fontSize: 15 },
  btn: { backgroundColor: '#7C3AED', borderRadius: 12, height: 46, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  btnText: { color: '#fff', fontSize: 15, fontWeight: '600' },
});
