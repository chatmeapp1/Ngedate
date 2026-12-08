import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@/components/I18nText';
import { Avatar, Diamond } from '@/components/ui';
import { api } from '@/lib/api';
import { compact } from '@/lib/format';

interface Summary {
  id: number;
  title: string;
  host: { id: number; displayName: string; avatarUrl: string | null };
  endedReason: string | null;
  durationSeconds: number;
  giftDiamonds: number;
  viewers: number;
  peakViewers: number;
  gifters: number;
  newFollowers: number;
}

const REASON: Record<string, string> = {
  limit: 'Siaran dihentikan karena mencapai batas durasi.',
  dropped: 'Siaran terputus karena sambungan hilang.',
  admin: 'Siaran dihentikan oleh admin.',
};

const clock = (sec: number) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(Math.floor(sec / 3600))}:${p(Math.floor((sec % 3600) / 60))}:${p(sec % 60)}`;
};

/** Layar "Live berakhir" untuk host: foto host diburamkan, durasi, pendapatan gift, penonton, pengirim gift, pengikut baru. */
export function LiveSummary({ liveId, onClose }: { liveId: number; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const [d, setD] = useState<Summary | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    // Siaran baru saja ditutup: coba beberapa kali bila server belum selesai menandai berakhir
    (async () => {
      for (let i = 0; i < 5 && alive; i++) {
        try {
          const r = await api.get<Summary>(`/api/live/${liveId}/summary`);
          if (alive) setD(r);
          return;
        } catch {
          await new Promise((r) => setTimeout(r, 800));
        }
      }
      if (alive) setFailed(true);
    })();
    return () => {
      alive = false;
    };
  }, [liveId]);

  return (
    <View style={s.root}>
      {d?.host.avatarUrl ? <Image source={{ uri: d.host.avatarUrl }} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={60} /> : null}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.55)' }]} />

      <View style={[s.head, { paddingTop: insets.top + 10 }]}>
        <Text style={s.title}>Live berakhir</Text>
        <Pressable onPress={onClose} hitSlop={12} style={s.x}>
          <Ionicons name="close" size={26} color="#fff" />
        </Pressable>
      </View>

      {!d ? (
        <View style={s.center}>{failed ? <Text style={s.muted}>Ringkasan siaran tidak tersedia.</Text> : <ActivityIndicator color="#fff" />}</View>
      ) : (
        <ScrollView contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 20, paddingBottom: 130 }}>
          <View style={s.ring}>
            <Avatar uri={d.host.avatarUrl} name={d.host.displayName} size={62} />
          </View>
          <Text style={s.id}>ID:{d.host.id}</Text>
          {d.endedReason && REASON[d.endedReason] ? <Text style={s.reason}>{REASON[d.endedReason]}</Text> : null}

          <View style={[s.card, { alignItems: 'center', paddingVertical: 16 }]}>
            <Text style={s.big}>{clock(d.durationSeconds)}</Text>
            <Text style={s.label}>Durasi live</Text>
          </View>

          <View style={[s.card, s.row3]}>
            <Stat value={compact(d.giftDiamonds)} label="Pendapatan hadiah" diamond />
            <Stat value={String(d.viewers)} label="Penonton" />
            <Stat value={String(d.peakViewers)} label="Penonton tertinggi" />
          </View>

          <View style={s.row2}>
            <View style={s.half}>
              <Text style={s.num}>{d.gifters}</Text>
              <Text style={s.label}>Pengirim hadiah</Text>
            </View>
            <View style={s.divider} />
            <View style={s.half}>
              <Text style={s.num}>{d.newFollowers}</Text>
              <Text style={s.label}>Pengikut baru</Text>
            </View>
          </View>
        </ScrollView>
      )}

      <View style={[s.footer, { paddingBottom: insets.bottom + 22 }]}>
        <Pressable onPress={onClose} style={s.btn}>
          <Text style={s.btnText}>Konfirmasi</Text>
        </Pressable>
      </View>
    </View>
  );
}

function Stat({ value, label, diamond }: { value: string; label: string; diamond?: boolean }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', gap: 4 }}>
      <Text style={s.num}>
        {value}
        {diamond ? <> <Diamond size={14} /></> : null}
      </Text>
      <Text style={[s.label, { textAlign: 'center' }]}>{label}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0B0714' },
  head: { alignItems: 'center', justifyContent: 'center', paddingBottom: 14 },
  title: { color: '#fff', fontSize: 15, fontWeight: '500' },
  x: { position: 'absolute', right: 18, bottom: 10 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  muted: { color: 'rgba(255,255,255,0.7)', fontSize: 13, fontWeight: '400' },
  ring: { marginTop: 6, borderRadius: 40, borderWidth: 2, borderColor: '#fff', padding: 2 },
  id: { color: '#fff', fontSize: 13, fontWeight: '400', marginTop: 10, marginBottom: 4 },
  reason: { color: '#FCD34D', fontSize: 11, fontWeight: '400', marginBottom: 6, textAlign: 'center' },
  card: { width: '100%', backgroundColor: 'rgba(255,255,255,0.09)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)', borderRadius: 16, marginTop: 12 },
  row3: { flexDirection: 'row', paddingVertical: 14, paddingHorizontal: 8 },
  big: { color: '#fff', fontSize: 22, fontWeight: '400' },
  num: { color: '#fff', fontSize: 17, fontWeight: '400' },
  label: { color: 'rgba(255,255,255,0.6)', fontSize: 11, fontWeight: '400' },
  row2: { width: '100%', flexDirection: 'row', alignItems: 'center', marginTop: 20 },
  half: { flex: 1, alignItems: 'center', gap: 4 },
  divider: { width: 1, height: 34, backgroundColor: 'rgba(255,255,255,0.2)' },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 28 },
  btn: { height: 46, borderRadius: 23, backgroundColor: '#8B5CF6', alignItems: 'center', justifyContent: 'center' },
  btnText: { color: '#fff', fontSize: 14, fontWeight: '500' },
});
