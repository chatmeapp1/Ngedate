import { detectCountry } from '@/lib/detectCountry';
import { unregisterPush } from '@/lib/push';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import * as Crypto from 'expo-crypto';
import { api, loadStoredState, onForcedLogout, setSession } from '@/lib/api';
import { storage } from '@/lib/storage';
import type { User } from '@/lib/types';

interface SessionResponse {
  accessToken: string;
  refreshToken: string;
  user: User;
}

interface AuthState {
  ready: boolean;
  user: User | null;
  login: (login: string, password: string) => Promise<void>;
  quickLogin: () => Promise<void>;
  /** Masuk dengan ID token Google; mengembalikan true bila akun baru dibuat */
  googleLogin: (idToken: string) => Promise<boolean>;
  logout: () => Promise<void>;
  refreshMe: () => Promise<User | null>;
  setUser: Dispatch<SetStateAction<User | null>>;
}

const AuthContext = createContext<AuthState | null>(null);

const KEY_DEVICE = 'amora.deviceKey';

// Kode rahasia acak untuk HP ini (dipakai Login cepat). Dibuat sekali, disimpan terenkripsi.
async function deviceKey(): Promise<string> {
  const existing = await storage.get(KEY_DEVICE);
  if (existing) return existing;
  const bytes = Crypto.getRandomBytes(32);
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  const key = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  await storage.set(KEY_DEVICE, key);
  return key;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);

  // Akun yang belum punya negara diisi otomatis dari zona waktu / bahasa perangkat.
  const fillCountry = useCallback(async (u: User): Promise<User> => {
    if (u.countryCode) return u;
    const code = detectCountry();
    if (!code) return u;
    try {
      await api.patch('/api/me', { countryCode: code });
      return { ...u, countryCode: code };
    } catch {
      return u;
    }
  }, []);

  const refreshMe = useCallback(async () => {
    try {
      const me = await fillCountry(await api.get<User>('/api/me'));
      setUser(me);
      return me;
    } catch {
      return null;
    }
  }, [fillCountry]);

  useEffect(() => {
    (async () => {
      const { hasSession } = await loadStoredState();
      if (hasSession) await refreshMe();
      setReady(true);
    })();
    return onForcedLogout(() => setUser(null));
  }, [refreshMe]);

  const startSession = useCallback(async (r: SessionResponse) => {
    await setSession({ accessToken: r.accessToken, refreshToken: r.refreshToken });
    setUser(await fillCountry(r.user));
  }, [fillCountry]);

  const value = useMemo<AuthState>(
    () => ({
      ready,
      user,
      setUser,
      refreshMe,
      login: async (login, password) => {
        await startSession(await api.post<SessionResponse>('/api/auth/login', { login, password }));
      },
      quickLogin: async () => {
        await startSession(await api.post<SessionResponse>('/api/auth/quick', { deviceKey: await deviceKey(), countryCode: detectCountry() }));
      },
      googleLogin: async (idToken) => {
        const r = await api.post<SessionResponse & { isNew?: boolean }>('/api/auth/google', { idToken, countryCode: detectCountry() });
        await startSession(r);
        return !!r.isNew;
      },
      logout: async () => {
        await unregisterPush();
        await setSession(null);
        setUser(null);
      },
    }),
    [ready, user, refreshMe, startSession]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth harus dipakai di dalam AuthProvider');
  return ctx;
}
