import Constants from 'expo-constants';

/**
 * Login Google. Modul native dimuat dengan aman: APK lama (tanpa modul ini) yang menerima
 * pembaruan OTA tidak boleh crash, hanya menyembunyikan tombol Google.
 */
type SigninModule = typeof import('@react-native-google-signin/google-signin');

let mod: SigninModule | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  mod = require('@react-native-google-signin/google-signin') as SigninModule;
} catch {
  mod = null;
}

const webClientId = (Constants.expoConfig?.extra?.googleWebClientId as string | undefined) ?? '';
let configured = false;

/** Tombol Google hanya muncul bila Client ID terisi dan modul native ada di APK ini */
export function googleAvailable(): boolean {
  return !!mod && !!webClientId;
}

/** Ambil ID token dari Google. Mengembalikan null bila pengguna membatalkan. */
export async function getGoogleIdToken(): Promise<string | null> {
  if (!mod || !webClientId) throw new Error('Login Google belum tersedia di versi aplikasi ini');
  const { GoogleSignin, statusCodes } = mod;
  if (!configured) {
    GoogleSignin.configure({ webClientId });
    configured = true;
  }
  try {
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    // Keluar dulu supaya pemilih akun selalu muncul (bisa ganti akun Google)
    await GoogleSignin.signOut().catch(() => {});
    const res = await GoogleSignin.signIn();
    if (res.type !== 'success') return null;
    const token = res.data.idToken;
    if (!token) throw new Error('Google tidak mengirim token. Coba lagi.');
    return token;
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === statusCodes.SIGN_IN_CANCELLED || code === statusCodes.IN_PROGRESS) return null;
    throw e;
  }
}
