import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppDialog } from '@/components/AppDialog';
import { CheckinModal } from '@/components/CheckinModal';
import { GiftOverlay } from '@/components/GiftOverlay';
import { LiveAnnounceRoot } from '@/components/LiveAnnounce';
import { MiniLiveRoot } from '@/components/MiniLive';
import { PushBridge } from '@/components/PushBridge';
import { Loading } from '@/components/ui';
import { UpdateWatcher } from '@/components/UpdateWatcher';
import { AuthProvider, useAuth } from '@/context/auth';
import { RealtimeProvider } from '@/context/realtime';
import { loadLang, onLangChange, patchAlert, type Lang } from '@/lib/i18n';
import { FONT_FILES, loadFontPref, onFontPrefChange } from '@/lib/font';
import { colors } from '@/lib/theme';

// Arahkan ke halaman login jika belum masuk, dan sebaliknya
function AuthGate() {
  const { ready, user, logout } = useAuth();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    if (!ready) return;
    const first = segments[0] ?? '';
    const inAuth = first === '(auth)';
    // Halaman yang boleh dibuka kapan saja
    const isPublic = ['privacy', 'terms'].includes(first);
    if (!user) {
      if (!inAuth && !isPublic) router.replace('/login');
      return;
    }
    // Web PWA: akun baru (role user) boleh menyelesaikan onboarding host saja.\n    // Akun user yang sudah selesai onboarding dan role selain host ditolak.\n    const webHostRegistration =\n      Platform.OS === 'web' &&\n      user.role !== 'host' &&\n      !user.profileCompleted &&\n      first === 'onboarding';\n    if (Platform.OS === 'web' && user.role !== 'host' && !webHostRegistration) {\n      void logout();\n      router.replace('/login');\n      return;\n    }\n    // Wajib lengkapi profil dulu setelah login pertama
    const needsProfile = !user.profileCompleted && user.role !== 'admin';
    // Host baru wajib verifikasi wajah (kecuali sedang ditinjau)
    // (host yang sudah disetujui admin, mis. dijadikan host langsung oleh admin, tidak dipaksa)
    const needsVerification =
      user.role === 'host' &&
      user.gender !== 'male' && // host cowok tidak perlu verifikasi wajah
      !user.verified &&
      user.hostStatus !== 'approved' &&
      ['none', 'rejected'].includes(user.verificationStatus ?? 'none');
    // Password sementara dari admin: wajib diganti dulu
    if (user.mustChangePassword) {
      if (first !== 'account-password' && !isPublic) router.replace('/account-password');
    } else if (needsProfile) {
      if (first !== 'onboarding' && !isPublic) router.replace('/onboarding');
    } else if (needsVerification) {
      if (first !== 'verification' && !isPublic) router.replace('/verification');
    } else if (inAuth || first === 'onboarding') {
      router.replace('/');
    }
  }, [ready, user, segments, router, logout]);

  if (!ready) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, justifyContent: 'center' }}>
        <Loading />
      </View>
    );
  }

  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: 'slide_from_right' }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="(auth)" options={{ animation: 'fade' }} />
    </Stack>
  );
}

export default function RootLayout() {
  // Bahasa: dimuat sekali di awal; saat diganti, layar dibuat ulang (key) supaya semua teks memakai bahasa baru
  const [lang, setLangState] = useState<Lang | null>(null);
  const [fontOn, setFontOn] = useState<boolean | null>(null);
  useEffect(() => {
    patchAlert();
    loadLang().then(setLangState);
    loadFontPref().then(setFontOn);
    const off = onFontPrefChange(setFontOn);
    const offLang = onLangChange(setLangState);
    return () => {
      off();
      offLang();
    };
  }, []);
  const [fontsOk, fontsErr] = useFonts(FONT_FILES);
  if (!lang || fontOn === null || (!fontsOk && !fontsErr)) return null;

  return (
    <SafeAreaProvider>
      <AuthProvider>
        <RealtimeProvider>
          <StatusBar style="dark" />
          <View key={`${lang}-${fontOn ? 'p' : 'r'}`} style={{ flex: 1 }}>
            <AuthGate />
            <GiftOverlay />
            <MiniLiveRoot />
            <LiveAnnounceRoot />
            <CheckinModal />
            <UpdateWatcher />
          </View>
          <PushBridge />
          <AppDialog />
        </RealtimeProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
