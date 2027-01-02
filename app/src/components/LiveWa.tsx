import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Modal, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '@/components/I18nText';
import { api } from '@/lib/api';
import { number } from '@/lib/format';
import { onRealtime } from '@/lib/realtime';

interface HostWa { host: true; enabled: boolean; target: number | null; number: string | null; min: number; max: number }
interface ViewerWa { host: false; enabled: boolean; target: number | null; spent: number; unlocked: boolean; number: string | null; link: string | null }

const errText = (e: unknown, fb: string) => (e instanceof Error ? e.message : fb);
const openWa = (link: string | null) => link && Linking.openURL(link).catch(() => Alert.alert('WhatsApp', 'WhatsApp tidak bisa dibuka di HP ini'));

function Sheet({ visible, onClose, children }: { visible: boolean; onClose: () => void; children: React.ReactNode }) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={s.backdrop} onPress={onClose} />
      <View style={s.sheet}>
        <View style={s.head}>
          <Ionicons name="logo-whatsapp" size={22} color="#25D366" />
          <Text style={s.title}>WhatsApp host</Text>
          <Pressable onPress={onClose} hitSlop={10}>
            <Ionicons name="close" size={22} color="#fff" />
          </Pressable>
        </View>
        {children}
      </View>
    </Modal>
  );
}

/**
 * Host: tombol WA di room live. Isi nomor WA dan target koin; penonton yang total gift-nya di siaran ini
 * mencapai target langsung mendapat nomor. Target kosong = mati.
 */
export function LiveWaHost({ liveId, top }: { liveId: number; top: number }) {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<HostWa | null>(null);
  const [num, setNum] = useState('');
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api.get<HostWa>(`/api/live/${liveId}/wa`).then((r) => {
      setInfo(r);
      setNum(r.number ?? '');
      setTarget(r.target ? String(r.target) : '');
    }).catch(() => {});
  }, [liveId]);
  useEffect(load, [load]);

  const save = async (off = false) => {
    const t = off ? null : Number(target.replace(/\D/g, ''));
    if (!off && (!t || (info && (t < info.min || t > info.max)))) {
      Alert.alert('Target koin', info ? `Isi target antara ${number(info.min)} dan ${number(info.max)} koin.` : 'Isi target koin.');
      return;
    }
    setBusy(true);
    try {
      const body: { target: number | null; number?: string } = { target: t };
      if (!off && num.trim() && num.trim() !== info?.number) body.number = num.trim();
      const r = await api.put<HostWa>(`/api/live/${liveId}/wa`, body);
      setInfo(r);
      setOpen(false);
    } catch (e) {
      Alert.alert('Gagal', errText(e, 'Pengaturan WA tidak bisa disimpan'));
    } finally {
      setBusy(false);
    }
  };

  const on = !!info?.enabled;
  return (
    <>
      <Pressable onPress={() => { load(); setOpen(true); }} hitSlop={8} style={[s.fab, { top }, on && s.fabOn]}>
        <Ionicons name="logo-whatsapp" size={20} color="#fff" />
      </Pressable>
      {on && info?.target ? (
        <View style={[s.tag, { top: top + 40 }]} pointerEvents="none">
          <Text style={s.tagText}>{number(info.target)}</Text>
        </View>
      ) : null}
      <Sheet visible={open} onClose={() => setOpen(false)}>
        <Text style={s.hint}>Penonton yang mengirim gift senilai target di live ini langsung bisa membuka WhatsApp kamu. Nomor tidak terlihat oleh penonton lain.</Text>
        <Text style={s.label}>Nomor WhatsApp</Text>
        <TextInput value={num} onChangeText={setNum} placeholder="08xxxxxxxxxx" placeholderTextColor="rgba(255,255,255,0.4)" keyboardType="phone-pad" maxLength={20} style={s.input} />
        <Text style={s.label}>Target gift (koin)</Text>
        <TextInput value={target} onChangeText={(x) => setTarget(x.replace(/\D/g, ''))} placeholder={info ? `Min ${number(info.min)}` : 'Contoh 50000'} placeholderTextColor="rgba(255,255,255,0.4)" keyboardType="number-pad" maxLength={10} style={s.input} />
        <View style={s.row}>
          {on ? (
            <Pressable onPress={() => save(true)} disabled={busy} style={[s.btn, s.ghost, busy && s.dim]}>
              <Text style={s.btnText}>Matikan</Text>
            </Pressable>
          ) : null}
          <Pressable onPress={() => save(false)} disabled={busy} style={[s.btn, { flex: 1 }, busy && s.dim]}>
            {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>{on ? 'Simpan' : 'Aktifkan'}</Text>}
          </Pressable>
        </View>
      </Sheet>
    </>
  );
}

/**
 * Penonton: tombol WA muncul bila host memasang target. Menampilkan kemajuan gift di live ini;
 * setelah target tercapai tombol berubah menjadi "Buka WhatsApp".
 */
export function LiveWaViewer({ liveId, target, top, onGift }: { liveId: number; target: number | null | undefined; top: number; onGift?: () => void }) {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<ViewerWa | null>(null);

  const load = useCallback(() => {
    api.get<ViewerWa>(`/api/live/${liveId}/wa`).then(setInfo).catch(() => {});
  }, [liveId]);
  useEffect(() => { if (target) load(); }, [target, load]);
  useEffect(
    () =>
      onRealtime<{ id: number; number: string; link: string | null }>('live:wa-unlocked', (e) => {
        if (e.id !== liveId) return;
        setInfo((i) => ({ ...(i ?? { host: false, enabled: true, target: target ?? null, spent: 0 }), unlocked: true, number: e.number, link: e.link }));
        Alert.alert('WhatsApp host terbuka 🎉', `Nomor: ${e.number}`, [
          { text: 'Nanti', style: 'cancel' },
          { text: 'Buka WhatsApp', onPress: () => openWa(e.link) },
        ]);
      }),
    [liveId, target]
  );

  if (!target && !info?.unlocked) return null;
  const unlocked = !!info?.unlocked;
  const spent = info?.spent ?? 0;
  const goal = target ?? info?.target ?? 0;
  const left = Math.max(0, goal - spent);
  const pct = goal ? Math.min(1, spent / goal) : 0;

  return (
    <>
      <Pressable onPress={() => { load(); setOpen(true); }} hitSlop={8} style={[s.fab, { top }, unlocked && s.fabOn]}>
        <Ionicons name="logo-whatsapp" size={20} color="#fff" />
        {!unlocked ? (
          <View style={s.lock}>
            <Ionicons name="lock-closed" size={9} color="#fff" />
          </View>
        ) : null}
      </Pressable>
      <Sheet visible={open} onClose={() => setOpen(false)}>
        {unlocked ? (
          <>
            <Text style={s.hint}>WhatsApp host sudah terbuka untukmu.</Text>
            <Text style={s.number} selectable>{info?.number}</Text>
            <View style={s.row}>
              <Pressable onPress={() => { Clipboard.setStringAsync(info?.number ?? ''); Alert.alert('Disalin', 'Nomor WhatsApp disalin'); }} style={[s.btn, s.ghost]}>
                <Text style={s.btnText}>Salin</Text>
              </Pressable>
              <Pressable onPress={() => openWa(info?.link ?? null)} style={[s.btn, s.green, { flex: 1 }]}>
                <Text style={s.btnText}>Buka WhatsApp</Text>
              </Pressable>
            </View>
          </>
        ) : (
          <>
            <Text style={s.hint}>Kirim gift senilai {number(goal)} koin di live ini untuk membuka WhatsApp host.</Text>
            <View style={s.bar}>
              <View style={[s.fill, { width: `${pct * 100}%` }]} />
            </View>
            <Text style={s.progress}>{number(spent)} / {number(goal)} koin · kurang {number(left)}</Text>
            {onGift ? (
              <Pressable onPress={() => { setOpen(false); onGift(); }} style={[s.btn, { marginTop: 6 }]}>
                <Text style={s.btnText}>Kirim gift</Text>
              </Pressable>
            ) : null}
          </>
        )}
      </Sheet>
    </>
  );
}

const s = StyleSheet.create({
  fab: { position: 'absolute', right: 14, width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', zIndex: 30 },
  fabOn: { backgroundColor: '#25D366' },
  lock: { position: 'absolute', right: -2, bottom: -2, width: 16, height: 16, borderRadius: 8, backgroundColor: '#EF4444', alignItems: 'center', justifyContent: 'center' },
  tag: { position: 'absolute', right: 8, minWidth: 50, paddingHorizontal: 6, height: 18, borderRadius: 9, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', zIndex: 30 },
  tagText: { color: '#fff', fontSize: 10 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { backgroundColor: '#1A1230', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18, paddingBottom: 30, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  title: { flex: 1, color: '#fff', fontSize: 16, fontWeight: '500' },
  hint: { color: 'rgba(255,255,255,0.75)', fontSize: 13, lineHeight: 19 },
  label: { color: '#fff', fontSize: 13, marginTop: 4 },
  input: { backgroundColor: 'rgba(255,255,255,0.08)', borderRadius: 12, paddingHorizontal: 14, height: 46, color: '#fff', fontSize: 15 },
  row: { flexDirection: 'row', gap: 10, marginTop: 8 },
  btn: { height: 46, borderRadius: 23, backgroundColor: '#8B5CF6', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 22 },
  ghost: { backgroundColor: 'rgba(255,255,255,0.12)' },
  green: { backgroundColor: '#25D366' },
  dim: { opacity: 0.6 },
  btnText: { color: '#fff', fontSize: 14, fontWeight: '500' },
  number: { color: '#fff', fontSize: 24, fontWeight: '500', textAlign: 'center', marginVertical: 6 },
  bar: { height: 10, borderRadius: 5, backgroundColor: 'rgba(255,255,255,0.12)', overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: '#25D366' },
  progress: { color: 'rgba(255,255,255,0.8)', fontSize: 12, textAlign: 'center' },
});
