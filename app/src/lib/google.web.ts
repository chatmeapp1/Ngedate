import Constants from 'expo-constants';

const clientId = (Constants.expoConfig?.extra?.googleWebClientId as string | undefined) ?? '';

type GoogleCredentialResponse = { credential?: string };
type GoogleIdentity = {
  accounts: {
    id: {
      initialize: (options: { client_id: string; callback: (response: GoogleCredentialResponse) => void; auto_select?: boolean }) => void;
      prompt: (callback?: (notification: { isNotDisplayed?: () => boolean; isSkippedMoment?: () => boolean }) => void) => void;
      cancel: () => void;
    };
  };
};
declare global {
  interface Window { google?: GoogleIdentity; }
}

let scriptPromise: Promise<void> | null = null;
function loadGoogleScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('Login Google hanya tersedia di browser.'));
  if (window.google) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>('script[data-amora-google]');
      const script = existing ?? document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.dataset.amoraGoogle = 'true';
      script.onload = () => resolve();
      script.onerror = () => { scriptPromise = null; reject(new Error('Tidak dapat memuat layanan Google. Periksa koneksi lalu coba lagi.')); };
      if (!existing) document.head.appendChild(script);
    });
  }
  return scriptPromise;
}

export function googleAvailable(): boolean {
  return !!clientId;
}

export async function getGoogleIdToken(): Promise<string | null> {
  if (!clientId) throw new Error('Google Web Client ID belum diatur.');
  await loadGoogleScript();
  return new Promise((resolve, reject) => {
    const google = window.google;
    if (!google) return reject(new Error('Layanan Google belum siap.'));
    let settled = false;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      value ? resolve(value) : resolve(null);
    };
    const timer = window.setTimeout(() => finish(null), 120000);
    google.accounts.id.initialize({
      client_id: clientId,
      callback: (response) => {
        if (response.credential) finish(response.credential);
        else { settled = true; window.clearTimeout(timer); reject(new Error('Google tidak mengirim ID token.')); }
      },
      auto_select: false,
    });
    google.accounts.id.prompt((notice) => {
      if (notice.isNotDisplayed?.() || notice.isSkippedMoment?.()) {
        settled = true;
        window.clearTimeout(timer);
        reject(new Error('Pemilih akun Google tidak dapat ditampilkan. Pastikan domain Web Client ID sudah diizinkan di Google Cloud.'));
      }
    });
  });
}
