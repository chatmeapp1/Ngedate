const API_BASE = import.meta.env.VITE_API_BASE || 'https://api.amoralive.net';

export type Session = { accessToken: string; refreshToken: string };
let session: Session | null = null;

export function restoreSession() {
  try {
    const raw = localStorage.getItem('amora.anchor.session');
    session = raw ? JSON.parse(raw) as Session : null;
  } catch {
    session = null;
  }
  return !!session;
}

export function saveSession(next: Session | null) {
  session = next;
  if (next) localStorage.setItem('amora.anchor.session', JSON.stringify(next));
  else localStorage.removeItem('amora.anchor.session');
}

async function refresh() {
  if (!session) return false;
  const response = await fetch(`${API_BASE}/api/auth/refresh`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ refreshToken: session.refreshToken }),
  });
  if (!response.ok) {
    saveSession(null);
    return false;
  }
  const next = await response.json() as Session;
  saveSession(next);
  return true;
}

export async function request<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const headers = new Headers(init.headers);
  if (session?.accessToken) headers.set('authorization', `Bearer ${session.accessToken}`);
  if (init.body && !(init.body instanceof FormData)) headers.set('content-type', 'application/json');
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, { ...init, headers, cache: init.cache ?? ((!init.method || init.method.toUpperCase() === 'GET') ? 'no-store' : undefined) });
  } catch {
    throw new Error('Tidak dapat terhubung ke server. Periksa koneksi internet.');
  }
  const data = await response.json().catch(() => null);
  if (response.ok) return data as T;
  const code = data?.error?.code;
  if (response.status === 401 && code === 'TOKEN_EXPIRED' && retry && await refresh()) {
    return request<T>(path, init, false);
  }
  if (code === 'SESSION_REPLACED') {
    saveSession(null);
    throw new Error('Sesi PWA sudah digantikan oleh login dari perangkat lain. Silakan login kembali.');
  }
  throw new Error(data?.error?.message || 'Permintaan gagal. Silakan coba lagi.');
}

export async function login(loginId: string, password: string) {
  const result = await request<Session & { user: { role: string } }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ login: loginId.trim(), password }),
  });
  if (result.user?.role !== 'host') {
    saveSession(null);
    throw new Error('Akun ini bukan akun Host Amora Live.');
  }
  saveSession({ accessToken: result.accessToken, refreshToken: result.refreshToken });
  return result.user;
}

export const api = {
  get: <T,>(path: string) => request<T>(path),
  post: <T,>(path: string, body?: unknown) => request<T>(path, { method: 'POST', body: JSON.stringify(body ?? {}) }),
  patch: <T,>(path: string, body?: unknown) => request<T>(path, { method: 'PATCH', body: JSON.stringify(body ?? {}) }),
  del: <T,>(path: string) => request<T>(path, { method: 'DELETE' }),
};
