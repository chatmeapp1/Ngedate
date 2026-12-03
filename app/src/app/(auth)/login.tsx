import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { Link, router } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, Alert, Animated, Image, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/I18nText';
import { LanguageSwitch } from '@/components/LanguageSwitch';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { VideoBackground } from '@/components/VideoBackground';
import { useAuth } from '@/context/auth';
import { errorMessage } from '@/lib/api';
import { getGoogleIdToken, googleAvailable } from '@/lib/google';
import { radius } from '@/lib/theme';

export default function Welcome() {
  const insets = useSafeAreaInsets();
  const { quickLogin, googleLogin } = useAuth();
  const [agreed, setAgreed] = useState(false);
  const [loading, setLoading] = useState(false);
  const shake = useRef(new Animated.Value(0)).current;

  // Wajib centang persetujuan dulu; kalau belum, kotak centang digoyang
  const requireConsent = () => {
    if (agreed) return true;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    Animated.sequence(
      [10, -10, 8, -8, 0].map((v) => Animated.timing(shake, { toValue: v, duration: 60, useNativeDriver: true }))
    ).start();
    return false;
  };

  const onQuick = async () => {
    if (!requireConsent()) return;
    setLoading(true);
    try {
      await quickLogin();
    } catch (e) {
      Alert.alert('Gagal masuk', errorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  const onGoogle = async () => {
    if (!requireConsent()) return;
    setLoading(true);
    try {
      const idToken = await getGoogleIdToken();
      if (idToken) await googleLogin(idToken);
    } catch (e) {
      Alert.alert('Gagal masuk dengan Google', errorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  const onAccount = () => {
    if (requireConsent()) router.push('/account');
  };

  return (
    <View style={{ flex: 1, backgroundColor: '#1A0B2E' }}>
      <VideoBackground />

      <View style={{ position: 'absolute', left: 16, top: insets.top + 8, zIndex: 5 }}>
        <LanguageSwitch compact />
      </View>

      <View style={s.brand}>
        <LinearGradient colors={['#A855F7', '#EC4899']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.logo}>
          <Ionicons name="chatbubble" size={44} color="#fff" style={{ position: 'absolute' }} />
          <Ionicons name="heart" size={20} color="#EC4899" style={{ marginBottom: 4 }} />
        </LinearGradient>
        <Text style={s.welcome}>Welcome</Text>
        <Text style={s.appName}>Amora Live</Text>
        <Text style={s.tagline}>Ngobrol seru dengan teman baru</Text>
      </View>

      <View style={[s.actions, { paddingBottom: insets.bottom + 20 }]}>
        <Pressable onPress={onQuick} disabled={loading} style={({ pressed }) => pressed && { opacity: 0.85 }}>
          <LinearGradient colors={['#EC4899', '#D946EF']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.btn}>
            {loading ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <>
                <View style={s.btnIcon}>
                  <Ionicons name="flash" size={19} color="#fff" />
                </View>
                <Text style={s.btnText}>Login cepat</Text>
              </>
            )}
          </LinearGradient>
        </Pressable>

        <Pressable onPress={onAccount} style={({ pressed }) => [s.btn, s.btnDark, pressed && { opacity: 0.85 }]}>
          <View style={s.btnIcon}>
            <Ionicons name="person-circle-outline" size={22} color="#fff" />
          </View>
          <Text style={s.btnText}>Login via Akun</Text>
        </Pressable>

        {googleAvailable() ? (
          <Pressable onPress={onGoogle} disabled={loading} style={({ pressed }) => [s.btn, s.btnGoogle, pressed && { opacity: 0.85 }]}>
            <View style={s.btnIcon}>
              <Image source={require('../../../assets/google-g.png')} style={{ width: 20, height: 20 }} />
            </View>
            <Text style={[s.btnText, { color: '#1F1F1F' }]}>Login via Google</Text>
          </Pressable>
        ) : null}

        <Animated.View style={[s.consent, { transform: [{ translateX: shake }] }]}>
          <Pressable onPress={() => setAgreed((v) => !v)} hitSlop={10} style={[s.check, agreed && s.checkOn]}>
            {agreed ? <Ionicons name="checkmark" size={14} color="#fff" /> : null}
          </Pressable>
          <Text style={s.consentText}>
            Saya berusia 18 tahun ke atas dan menyetujui{' '}
            <Link href="/privacy" style={s.link}>
              Kebijakan Privasi
            </Link>{' '}
            serta{' '}
            <Link href="/terms" style={s.link}>
              Ketentuan Layanan
            </Link>
          </Text>
        </Animated.View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  brand: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, paddingTop: 40 },
  logo: {
    width: 84,
    height: 84,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#EC4899',
    shadowOpacity: 0.5,
    shadowRadius: 20,
    elevation: 12,
  },
  appName: { color: '#fff', fontSize: 26, fontWeight: '800', marginTop: 2, letterSpacing: -0.3 },
  welcome: { color: 'rgba(255,255,255,0.8)', fontSize: 14, marginTop: 14 },
  tagline: { color: 'rgba(255,255,255,0.85)', fontSize: 13, textAlign: 'center', marginTop: 4 },
  actions: { paddingHorizontal: 40, gap: 10 },
  btn: {
    height: 48,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnGoogle: { backgroundColor: '#FFFFFF' },
  btnDark: { backgroundColor: 'rgba(10,6,20,0.85)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
  btnIcon: { position: 'absolute', left: 18 },
  btnText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  consent: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginTop: 6, paddingHorizontal: 4 },
  check: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.8)',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  checkOn: { backgroundColor: '#EC4899', borderColor: '#EC4899' },
  consentText: { flex: 1, color: 'rgba(255,255,255,0.75)', fontSize: 13, lineHeight: 19 },
  link: { color: '#fff', textDecorationLine: 'underline', fontWeight: '700' },
});
