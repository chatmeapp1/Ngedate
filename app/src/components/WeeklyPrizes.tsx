import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@/components/I18nText';
import { Avatar } from '@/components/ui';
import { api } from '@/lib/api';
import { number } from '@/lib/format';

interface Info {
  enabled: boolean;
  endsAt: string;
  minSenders: number;
  minHosts: number;
  prizes: { senders: { rank: number; text: string }[]; hosts: { rank: number; text: string }[] };
  lastWeek: { weekStart: string; winners: { type: 'senders' | 'hosts'; rank: number; score: number; user: { id: number; displayName: string; avatarUrl: string | null } }[] };
}

const GOLD = '#F5D78A';

function left(iso: string) {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return 'segera dibagikan';
  const d = Math.floor(ms / 86400000);
  const h = Math.floor((ms % 86400000) / 3600000);
  return d > 0 ? `berakhir ${d} hari ${h} jam lagi` : `berakhir ${h} jam lagi`;
}

/** Tombol "Hadiah juara mingguan" + jendela berisi daftar hadiah dan juara minggu lalu. Disembunyikan bila fitur dimatikan. */
export function WeeklyPrizes() {
  const insets = useSafeAreaInsets();
  const [info, setInfo] = useState<Info | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    api.get<Info>('/api/rankings/rewards').then(setInfo).catch(() => {});
  }, []);
  if (!info || !info.enabled) return null;

  const section = (title: string, list: Info['prizes']['senders'], min: number, unit: string) => (
    <View style={s.section}>
      <Text style={s.sectionTitle}>{title}</Text>
      {list.filter((p) => p.text).map((p) => (
        <View key={p.rank} style={s.prizeRow}>
          <Text style={s.rank}>#{p.rank}</Text>
          <Text style={s.prizeText}>{p.text}</Text>
        </View>
      ))}
      {min > 0 ? <Text style={s.min}>Minimal {number(min)} {unit} untuk berhak</Text> : null}
    </View>
  );

  return (
    <>
      <Pressable onPress={() => setOpen(true)} style={s.pill}>
        <Ionicons name="trophy" size={14} color={GOLD} />
        <Text style={s.pillText}>Hadiah juara mingguan · {left(info.endsAt)}</Text>
        <Ionicons name="chevron-forward" size={14} color={GOLD} />
      </Pressable>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)} statusBarTranslucent>
        <Pressable style={s.backdrop} onPress={() => setOpen(false)} />
        <LinearGradient colors={['#2B1654', '#170D2E', '#10091F']} style={[s.sheet, { paddingBottom: insets.bottom + 10 }]}>
          <View style={s.handle} />
          <View style={s.head}>
            <Text style={s.title}>🏆 Hadiah juara mingguan</Text>
            <Pressable onPress={() => setOpen(false)} hitSlop={10}>
              <Ionicons name="close" size={20} color="rgba(255,255,255,0.6)" />
            </Pressable>
          </View>
          <ScrollView style={{ maxHeight: 440 }} contentContainerStyle={{ gap: 12, paddingBottom: 6 }}>
            <Text style={s.note}>Tiap Senin pagi (WIB), 3 teratas minggu lalu mendapat hadiah otomatis. Minggu ini {left(info.endsAt)}.</Text>
            {section('Pengirim gift', info.prizes.senders, info.minSenders, 'koin dibelanjakan')}
            {section('Host', info.prizes.hosts, info.minHosts, 'diamond')}
            <View style={s.section}>
              <Text style={s.sectionTitle}>Juara minggu lalu</Text>
              {!info.lastWeek.winners.length ? <Text style={s.min}>Belum ada juara yang menerima hadiah.</Text> : null}
              {info.lastWeek.winners.map((w) => (
                <View key={`${w.type}${w.rank}`} style={s.winner}>
                  <Text style={s.rank}>#{w.rank}</Text>
                  <Avatar uri={w.user.avatarUrl} name={w.user.displayName} size={28} />
                  <Text style={s.winnerName} numberOfLines={1}>
                    {w.user.displayName}
                  </Text>
                  <Text style={s.winnerTag}>{w.type === 'hosts' ? 'host' : 'pengirim'}</Text>
                </View>
              ))}
            </View>
          </ScrollView>
        </LinearGradient>
      </Modal>
    </>
  );
}

const s = StyleSheet.create({
  pill: { flexDirection: 'row', alignItems: 'center', alignSelf: 'center', gap: 6, marginTop: 10, paddingHorizontal: 12, height: 30, borderRadius: 15, borderWidth: 1, borderColor: 'rgba(245,215,138,0.5)', backgroundColor: 'rgba(20,6,60,0.45)' },
  pillText: { color: GOLD, fontSize: 11.5, fontWeight: '500' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: { borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 14, paddingTop: 8, borderTopWidth: 1, borderColor: 'rgba(196,181,253,0.28)' },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.25)', marginBottom: 8 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  title: { color: '#fff', fontSize: 14, fontWeight: '500' },
  note: { color: 'rgba(255,255,255,0.65)', fontSize: 11.5, lineHeight: 17 },
  section: { backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: 14, padding: 12, gap: 6 },
  sectionTitle: { color: GOLD, fontSize: 12.5, fontWeight: '500', marginBottom: 2 },
  prizeRow: { flexDirection: 'row', gap: 8 },
  rank: { color: '#FDE68A', fontSize: 12.5, fontWeight: '500', width: 24 },
  prizeText: { flex: 1, color: '#fff', fontSize: 12.5, lineHeight: 18 },
  min: { color: 'rgba(255,255,255,0.5)', fontSize: 11 },
  winner: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  winnerName: { flex: 1, color: '#fff', fontSize: 12.5 },
  winnerTag: { color: 'rgba(255,255,255,0.55)', fontSize: 11 },
});
