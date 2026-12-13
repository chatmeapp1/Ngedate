import { Ionicons } from '@expo/vector-icons';
import * as Updates from 'expo-updates';
import { useEffect, useRef, useState } from 'react';
import { Alert, AppState, Modal, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { colors, radius } from '@/lib/theme';

const CHECK_EVERY_MS = 10 * 60 * 1000; // jangan cek lebih sering dari 10 menit

/**
 * Update OTA: cek versi baru saat aplikasi dibuka / kembali dari background.
 * Kalau ada, unduh di belakang layar lalu tampilkan banner "Mulai ulang".
 */
export function UpdateWatcher() {
  const [ready, setReady] = useState(false);
  const lastCheck = useRef(0);
  const busy = useRef(false);

  useEffect(() => {
    // Tidak aktif di mode pengembangan / pratinjau web
    if (__DEV__ || !Updates.isEnabled) return;

    const check = async () => {
      if (busy.current || Date.now() - lastCheck.current < CHECK_EVERY_MS) return;
      busy.current = true;
      lastCheck.current = Date.now();
      try {
        const res = await Updates.checkForUpdateAsync();
        if (res.isAvailable) {
          await Updates.fetchUpdateAsync();
          setReady(true);
        }
      } catch {
        // tanpa internet / server update tidak bisa dihubungi: abaikan
      } finally {
        busy.current = false;
      }
    };

    check();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') check();
    });
    return () => sub.remove();
  }, []);

  // Tutup pop-up dulu, baru muat ulang: di Android, reloadAsync yang dipanggil saat Modal masih terbuka bisa macet
  const restart = () => {
    setReady(false);
    setTimeout(() => {
      Updates.reloadAsync().catch(() => {
        Alert.alert('Gagal memuat ulang', 'Tutup aplikasi sepenuhnya lalu buka lagi untuk memakai versi baru.');
      });
    }, 350);
  };

  if (!ready) return null;

  return (
    <Modal transparent animationType="fade" visible onRequestClose={() => setReady(false)} statusBarTranslucent>
      <View style={s.backdrop}>
        <View style={s.card}>
          <View style={s.iconWrap}>
            <Ionicons name="sparkles" size={28} color="#fff" />
          </View>
          <Text style={s.title}>Versi baru Amora sudah siap</Text>
          <Text style={s.sub}>Mulai ulang aplikasi untuk memakai pembaruan terbaru.</Text>
          <Pressable onPress={restart} style={({ pressed }) => [s.btn, pressed && { opacity: 0.8 }]}>
            <Text style={s.btnText}>Mulai ulang</Text>
          </Pressable>
          <Pressable hitSlop={8} onPress={() => setReady(false)} style={{ marginTop: 12 }}>
            <Text style={s.later}>Nanti</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

// Info versi untuk ditampilkan di menu Saya (membantu saat melaporkan masalah)
export function versionLabel(appVersion?: string) {
  const id = Updates.updateId ? Updates.updateId.slice(0, 8) : 'bawaan';
  return `Versi ${appVersion ?? '?'} · update ${id}`;
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 },
  card: { width: '100%', maxWidth: 340, backgroundColor: '#1E1245', borderRadius: 24, borderWidth: 1, borderColor: 'rgba(196,181,253,0.35)', paddingHorizontal: 22, paddingTop: 26, paddingBottom: 18, alignItems: 'center' },
  iconWrap: { width: 60, height: 60, borderRadius: 30, backgroundColor: '#8B5CF6', alignItems: 'center', justifyContent: 'center', marginBottom: 14 },
  title: { color: '#fff', fontWeight: '800', fontSize: 18, textAlign: 'center' },
  sub: { color: 'rgba(255,255,255,0.7)', fontSize: 13.5, textAlign: 'center', marginTop: 8, marginBottom: 18 },
  btn: { backgroundColor: colors.pink, alignSelf: 'stretch', height: 46, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  btnText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  later: { color: 'rgba(255,255,255,0.6)', fontSize: 13.5, fontWeight: '600' },
});
