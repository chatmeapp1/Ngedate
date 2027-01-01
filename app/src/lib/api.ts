import { storage } from '@/lib/storage';
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import { Alert, Platform } from 'react-native';
import { IS_PLAY } from '@/lib/store';

const KEY_SERVER = 'amora.server';
const KEY_SESSION = 'amora.session';
const KEY_DEVICE_ID = 'amora.deviceId';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

interface Session {
  accessToken: string;
  refreshToken: string;
}

let serverUrl: string = (Constants.expoConfig?.extra?.apiUrl as string | undefined) ?? '';
let session: Session | null = null;
let refreshing: Promise<boolean> | null = null;
const logoutListeners = new Set<() => void>();

// ID perangkat (acak, bukan rahasia) dikirim di header agar admin bisa mengenali perangkat. Terpisah dari kunci login cepat.
let deviceId: string | null = null;
async function ensureDeviceId() {
  try {
    let id = await storage.get(KEY_DEVICE_ID);
    if (!id) {
      id = Array.from(Crypto.getRandomBytes(12), (b) => b.toString(16).padStart(2, '0')).join('');
      await storage.set(KEY_DEVICE_ID, id);
    }
    deviceId = id;
  } catch {
    deviceId = null;
  }
}

/** Akun dipakai login di perangkat lain: bersihkan sesi di sini dan beri tahu pengguna */
async function sessionReplaced() {
  if (!session) return;
  await setSession(null);
  logoutListeners.forEach((fn) => fn());
  Alert.alert('Keluar otomatis', 'Akun ini sedang dipakai login di perangkat lain, jadi perangkat ini dikeluarkan.');
}

export async function loadStoredState() {
  await ensureDeviceId();
  const stored = await storage.get(KEY_SESSION);
  // Alamat server kini tertanam di build. Hapus sisa alamat manual dari versi lama supaya tidak menimpanya.
  storage.remove(KEY_SERVER).catch(() => {});
  session = stored ? (JSON.parse(stored) as Session) : null;
  return { hasSession: !!session };
}

export function getServerUrl() {
  return serverUrl;
}

/** Alamat situs publik untuk tautan yang dibagikan: api.amoralive.net -> amoralive.net (server yang sama). */
export function getSiteUrl() {
  return serverUrl.replace(/^(https?:\/\/)api\./i, '$1');
}

export function getAccessToken() {
  return session?.accessToken ?? null;
}

export async function setSession(next: Session | null) {
  session = next;
  if (next) await storage.set(KEY_SESSION, JSON.stringify(next));
  else await storage.remove(KEY_SESSION);
}

export function onForcedLogout(fn: () => void) {
  logoutListeners.add(fn);
  return () => {
    logoutListeners.delete(fn);
  };
}

async function refreshSession(): Promise<boolean> {
  if (!session) return false;
  refreshing ??= (async () => {
    let replaced = false;
    try {
      const res = await fetch(`${serverUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(deviceId ? { 'x-device-id': deviceId } : {}) },
        body: JSON.stringify({ refreshToken: session!.refreshToken }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        if (err?.error?.code === 'SESSION_REPLACED') replaced = true;
        throw new Error('refresh gagal');
      }
      const data = (await res.json()) as Session;
      await setSession({ accessToken: data.accessToken, refreshToken: data.refreshToken });
      return true;
    } catch {
      if (replaced) {
        await sessionReplaced();
      } else {
        await setSession(null);
        logoutListeners.forEach((fn) => fn());
      }
      return false;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

type Body = Record<string, unknown> | FormData | undefined;

async function request<T>(method: string, path: string, body?: Body, retry = true): Promise<T> {
  if (!serverUrl) throw new ApiError(0, 'NO_SERVER', 'Alamat server belum diatur');
  const headers: Record<string, string> = {};
  if (deviceId) headers['x-device-id'] = deviceId;
  if (IS_PLAY) headers['x-app-store'] = 'play'; // server mematikan fitur yang dilarang Google untuk versi Play
  if (session) headers.authorization = `Bearer ${session.accessToken}`;
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  let res: Response;
  try {
    res = await fetch(`${serverUrl}${path}`, { method, headers, body: payload });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Tidak bisa terhubung ke server. Periksa internet atau alamat server.');
  }

  const data = await res.json().catch(() => null);
  if (res.ok) return data as T;

  const code: string = data?.error?.code ?? 'ERROR';
  if (code === 'ACCOUNT_DELETED' && session) {
    // Akun sudah dihapus (mis. dari HP lain): sesi di sini dibersihkan
    await setSession(null);
    logoutListeners.forEach((fn) => fn());
  }
  if (code === 'SESSION_REPLACED') await sessionReplaced();
  if (res.status === 401 && code === 'TOKEN_EXPIRED' && retry && (await refreshSession())) {
    return request<T>(method, path, body, false);
  }
  throw new ApiError(res.status, code, data?.error?.message ?? 'Terjadi kesalahan');
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: Body) => request<T>('POST', path, body ?? {}),
  patch: <T>(path: string, body: Body) => request<T>('PATCH', path, body),
  put: <T>(path: string, body: Body) => request<T>('PUT', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
};

// Unggah gambar dari URI lokal (hasil image picker)
export async function imageForm(uri: string, mimeType?: string | null, webFile?: Blob | null) {
  const type = mimeType ?? 'image/jpeg';
  const ext = type.split('/')[1] ?? 'jpg';
  const form = new FormData();

  if (Platform.OS === 'web') {
    // Browser harus mengirim Blob/File asli, bukan objek { uri, name, type } milik React Native.
    const file = webFile ?? await fetch(uri).then((response) => {
      if (!response.ok) throw new Error('Tidak bisa membaca file gambar yang dipilih');
      return response.blob();
    });
    if (!file) throw new Error('File gambar tidak tersedia');
    form.append('file', file, `foto.${ext}`);
  } else {
    // React Native native menerima objek {uri, name, type} sebagai file.
    form.append('file', { uri, name: `foto.${ext}`, type } as unknown as Blob);
  }
  return form;
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return 'Terjadi kesalahan';
}
