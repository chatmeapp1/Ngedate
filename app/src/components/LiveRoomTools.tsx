import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import type { ComponentProps } from 'react';
import { useEffect, useState } from 'react';
import { Alert, Modal, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@/components/I18nText';
import { api, errorMessage } from '@/lib/api';
import { setLiveTools, useLiveTools } from '@/lib/liveTools';
import { useAuth } from '@/context/auth';
import { TRANSLATE_FOR_USERS } from '@/components/TranslateLink';

type IconName = ComponentProps<typeof Ionicons>['name'];

const FALLBACK_REASONS = [
  { key: 'spam', label: 'Spam / promosi' },
  { key: 'harassment', label: 'Kasar / pelecehan' },
  { key: 'scam', label: 'Penipuan / minta uang' },
  { key: 'sexual', label: 'Konten tidak pantas' },
  { key: 'underage', label: 'Diduga di bawah umur' },
  { key: 'other', label: 'Lainnya' },
];

function Tool({ icon, label, on, onPress }: { icon: IconName; label: string; on?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={s.tool}>
      <View style={[s.circle, on && s.circleOn]}>
        <Ionicons name={icon} size={22} color={on ? '#fff' : '#E5E0F5'} />
      </View>
      <Text style={s.label} numberOfLines={2}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Menu ⋯ di ruang live (penonton): alat ruangan dalam satu panel pendek di bawah layar. */
export function LiveRoomTools({ visible, onClose, hostId, hostName, onClearScreen }: { visible: boolean; onClose: () => void; hostId?: number; hostName?: string; onClearScreen: () => void }) {
  const insets = useSafeAreaInsets();
  const t = useLiveTools();
  const { user } = useAuth();
  const [step, setStep] = useState<'tools' | 'report'>('tools');
  const [reasons, setReasons] = useState(FALLBACK_REASONS);

  useEffect(() => {
    if (!visible) setStep('tools');
  }, [visible]);
  useEffect(() => {
    if (step !== 'report') return;
    api.get<{ key: string; label: string }[]>('/api/reports/reasons').then((r) => r.length && setReasons(r)).catch(() => {});
  }, [step]);

  const report = async (reason: string) => {
    if (!hostId) return;
    try {
      await api.post('/api/reports', { targetId: hostId, reason });
      onClose();
      Alert.alert('Laporan terkirim', 'Terima kasih. Tim kami akan meninjaunya.');
    } catch (e) {
      Alert.alert('Gagal', errorMessage(e));
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={s.backdrop} onPress={onClose} />
      <View style={[s.sheet, { paddingBottom: insets.bottom + 14 }]}>
        {step === 'tools' ? (
          <>
            <Text style={s.title}>Alat ruangan</Text>
            <View style={s.grid}>
              <Tool icon="alert-circle-outline" label="Lapor" onPress={() => setStep('report')} />
              <Tool icon="diamond-outline" label="Isi saldo" onPress={() => { onClose(); router.push('/topup'); }} />
              {TRANSLATE_FOR_USERS || user?.role !== 'user' ? <Tool icon="language-outline" label="Terjemah" on={t.translate} onPress={() => setLiveTools({ translate: !t.translate })} /> : null}
              <Tool icon="tv-outline" label="Bersihkan layar" onPress={() => { onClose(); onClearScreen(); }} />
              <Tool icon={t.noNotify ? 'notifications-off' : 'notifications-off-outline'} label="Tanpa notif" on={t.noNotify} onPress={() => setLiveTools({ noNotify: !t.noNotify })} />
              <Tool icon={t.muted ? 'volume-mute' : 'volume-mute-outline'} label="Bisukan suara" on={t.muted} onPress={() => setLiveTools({ muted: !t.muted })} />
              <Tool icon="sparkles" label="Kualitas HD" on={t.hd} onPress={() => setLiveTools(t.hd ? { hd: false } : { hd: true, saveData: false })} />
              <Tool icon="speedometer-outline" label="Hemat data" on={t.saveData} onPress={() => setLiveTools(t.saveData ? { saveData: false } : { saveData: true, hd: false })} />
              <Tool icon="sparkles-outline" label="Efek gift mati" on={t.giftFxOff} onPress={() => setLiveTools({ giftFxOff: !t.giftFxOff })} />
            </View>
          </>
        ) : (
          <>
            <Pressable onPress={() => setStep('tools')} hitSlop={8} style={s.back}>
              <Ionicons name="chevron-back" size={18} color="#fff" />
              <Text style={s.title}>Lapor {hostName ?? 'host'}</Text>
            </Pressable>
            {reasons.map((r) => (
              <Pressable key={r.key} onPress={() => report(r.key)} style={s.reason}>
                <Text style={s.reasonText}>{r.label}</Text>
              </Pressable>
            ))}
          </>
        )}
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1 },
  sheet: { backgroundColor: '#211B35', borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingTop: 14, paddingHorizontal: 14 },
  title: { color: '#fff', fontSize: 14, fontWeight: '600', marginBottom: 12, marginLeft: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  tool: { width: '25%', alignItems: 'center', marginBottom: 12, paddingHorizontal: 2 },
  circle: { width: 48, height: 48, borderRadius: 24, backgroundColor: 'rgba(255,255,255,0.1)', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
  circleOn: { backgroundColor: '#8B5CF6', borderColor: '#A78BFA' },
  label: { color: '#E5E0F5', fontSize: 10.5, marginTop: 5, textAlign: 'center' },
  back: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
  reason: { paddingVertical: 11, paddingHorizontal: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.12)' },
  reasonText: { color: '#E5E0F5', fontSize: 13 },
});
