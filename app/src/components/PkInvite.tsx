import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { Avatar, GradientButton } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import type { PkCandidate, PkInvites } from '@/lib/pk';

/** Host: pilih host lain yang sedang live untuk diajak Battle PK. */
export function PkInviteSheet({ visible, onClose, invites, onChanged }: { visible: boolean; onClose: () => void; invites: PkInvites | undefined; onChanged: () => void }) {
  const [items, setItems] = useState<PkCandidate[] | null>(null);
  const [busy, setBusy] = useState<number | null>(null);

  const load = useCallback(() => {
    api
      .get<{ items: PkCandidate[] }>('/api/live/pk/candidates')
      .then((r) => setItems(r.items))
      .catch(() => setItems([]));
  }, []);
  useEffect(() => {
    if (visible) {
      setItems(null);
      load();
    }
  }, [visible, load]);

  const invite = async (c: PkCandidate) => {
    setBusy(c.hostId);
    try {
      await api.post('/api/live/pk/invite', { hostId: c.hostId });
      onChanged();
    } catch (e) {
      Alert.alert('Tidak bisa mengajak PK', errorMessage(e));
      load();
    } finally {
      setBusy(null);
    }
  };
  const cancel = async () => {
    if (!invites?.outgoing) return;
    try {
      await api.post(`/api/live/pk/${invites.outgoing.id}/cancel`);
    } catch {
      /* sudah tidak berlaku */
    }
    onChanged();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.back} onPress={onClose}>
        <Pressable style={s.card} onPress={() => {}}>
          <Text style={s.title}>Battle PK</Text>
          <Text style={s.sub}>Ajak host lain yang sedang live. Yang skornya paling tinggi saat waktu habis menang.</Text>
          {invites?.outgoing ? (
            <View style={s.wait}>
              <ActivityIndicator color="#F5C451" />
              <Text style={s.waitTxt}>Menunggu {invites.outgoing.to.name} menjawab…</Text>
              <Pressable onPress={cancel} style={s.cancel}>
                <Text style={s.cancelTxt}>Batalkan</Text>
              </Pressable>
            </View>
          ) : items === null ? (
            <ActivityIndicator style={{ margin: 24 }} />
          ) : items.length === 0 ? (
            <Text style={s.empty}>Belum ada host lain yang sedang live dan bisa diajak.</Text>
          ) : (
            <ScrollView style={{ maxHeight: 360 }}>
              {items.map((c) => (
                <View key={c.hostId} style={s.row}>
                  <Avatar uri={c.avatarUrl} name={c.name} size={42} />
                  <View style={{ flex: 1 }}>
                    <Text style={s.name} numberOfLines={1}>{c.name}</Text>
                    <Text style={s.meta} numberOfLines={1}>👁 {c.viewers}{c.title ? ` · ${c.title}` : ''}</Text>
                  </View>
                  <Pressable disabled={busy !== null} onPress={() => invite(c)} style={s.go}>
                    {busy === c.hostId ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.goTxt}>Ajak PK</Text>}
                  </Pressable>
                </View>
              ))}
            </ScrollView>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/** Host: undangan PK yang masuk. */
export function PkIncoming({ invites, onChanged }: { invites: PkInvites | undefined; onChanged: () => void }) {
  const inc = invites?.incoming ?? null;
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!inc) return;
    const calc = () => setLeft(Math.max(0, Math.ceil((new Date(inc.expiresAt).getTime() - Date.now()) / 1000)));
    calc();
    const t = setInterval(calc, 500);
    return () => clearInterval(t);
  }, [inc]);
  const answer = async (accept: boolean) => {
    if (!inc) return;
    setBusy(true);
    try {
      await api.post(`/api/live/pk/${inc.id}/respond`, { accept });
    } catch (e) {
      if (accept) Alert.alert('PK tidak bisa dimulai', errorMessage(e));
    } finally {
      setBusy(false);
      onChanged();
    }
  };
  return (
    <Modal visible={!!inc && left > 0} transparent animationType="fade" onRequestClose={() => answer(false)}>
      <View style={s.back}>
        <View style={[s.card, { alignItems: 'center' }]}>
          <Text style={s.title}>Ajakan Battle PK</Text>
          {inc ? <Avatar uri={inc.from.avatarUrl} name={inc.from.name} size={64} /> : null}
          <Text style={s.name}>{inc?.from.name}</Text>
          <Text style={s.sub}>mengajakmu Battle PK. Dijawab dalam {left} detik.</Text>
          <View style={{ flexDirection: 'row', gap: 10, alignSelf: 'stretch' }}>
            <Pressable disabled={busy} onPress={() => answer(false)} style={[s.btn, { backgroundColor: '#3a2d63' }]}>
              <Text style={s.goTxt}>Tolak</Text>
            </Pressable>
            <View style={{ flex: 1 }}>
              <GradientButton title="Terima" onPress={() => answer(true)} loading={busy} />
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}


const s = StyleSheet.create({
  back: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  card: { backgroundColor: '#1a1330', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18, gap: 10, paddingBottom: 28 },
  title: { color: '#fff', fontSize: 17, fontWeight: '700' },
  sub: { color: 'rgba(255,255,255,0.7)', fontSize: 12.5, textAlign: 'center' },
  empty: { color: 'rgba(255,255,255,0.7)', textAlign: 'center', marginVertical: 24, fontSize: 13 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  name: { color: '#fff', fontSize: 14, fontWeight: '600' },
  meta: { color: 'rgba(255,255,255,0.6)', fontSize: 11.5 },
  go: { backgroundColor: '#8B5CF6', borderRadius: 16, paddingHorizontal: 14, height: 32, alignItems: 'center', justifyContent: 'center', minWidth: 78 },
  goTxt: { color: '#fff', fontWeight: '600', fontSize: 12.5 },
  btn: { borderRadius: 24, paddingHorizontal: 22, height: 48, alignItems: 'center', justifyContent: 'center' },
  wait: { alignItems: 'center', gap: 10, paddingVertical: 20 },
  waitTxt: { color: '#fff', fontSize: 13.5 },
  cancel: { backgroundColor: '#3a2d63', borderRadius: 16, paddingHorizontal: 18, paddingVertical: 8 },
  cancelTxt: { color: '#fff', fontSize: 12.5, fontWeight: '600' },
});
