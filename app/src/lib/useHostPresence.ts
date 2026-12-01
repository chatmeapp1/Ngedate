import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { onRealtime } from '@/lib/realtime';

const ASK_SECONDS = 30;

type Reason = 'manual' | 'auto' | 'prompt';

/**
 * Bukti siaran + cek kehadiran host.
 * - Admin bisa meminta foto kapan saja (event "live:snapshot-request").
 * - Bila host sunyi DAN tidak menyentuh layar selama `minutes` menit: ambil foto bukti lalu tanyakan
 *   "Kamu masih di sana?". Tidak dijawab dalam 30 detik -> foto terakhir diambil dan siaran diakhiri (onAbsent).
 */
export function useHostPresence(opts: {
  liveId: number | null;
  active: boolean;
  minutes: number;
  snapshot: () => Promise<string | null>;
  silentMs: () => number;
  onAbsent: () => void;
  /** naik tiap kali server menandai ada permintaan foto dari admin (cadangan bila socket putus) */
  requestTick?: number;
}) {
  const { liveId, active, minutes, snapshot, silentMs, onAbsent, requestTick = 0 } = opts;
  const lastTouch = useRef(Date.now());
  const [asking, setAsking] = useState(false);
  const [left, setLeft] = useState(ASK_SECONDS);
  const busy = useRef(false);
  const absentRef = useRef(onAbsent);
  absentRef.current = onAbsent;

  const upload = useCallback(
    async (reason: Reason) => {
      if (!liveId || busy.current) return;
      busy.current = true;
      try {
        const path = await snapshot();
        if (!path) return;
        const form = new FormData();
        form.append('reason', reason);
        form.append('file', { uri: path.startsWith('file://') ? path : `file://${path}`, name: 'snap.jpg', type: 'image/jpeg' } as unknown as Blob);
        await api.post(`/api/live/${liveId}/snapshot`, form);
      } catch {
        /* bukti gagal diunggah: abaikan, siaran tetap jalan */
      } finally {
        busy.current = false;
      }
    },
    [liveId, snapshot]
  );

  // Permintaan foto dari admin
  useEffect(() => {
    if (!active || !liveId) return;
    return onRealtime<{ streamId?: number }>('live:snapshot-request', (e) => {
      if (!e?.streamId || e.streamId === liveId) upload('manual');
    });
  }, [active, liveId, upload]);

  useEffect(() => {
    if (active && requestTick > 0) upload('manual');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestTick]);

  // Pantau kesunyian + tidak ada sentuhan
  useEffect(() => {
    if (!active || !liveId || !minutes || asking) return;
    lastTouch.current = Date.now();
    const t = setInterval(() => {
      const idle = Math.min(Date.now() - lastTouch.current, silentMs());
      if (idle >= minutes * 60000) {
        upload('auto');
        setLeft(ASK_SECONDS);
        setAsking(true);
      }
    }, 10000);
    return () => clearInterval(t);
  }, [active, liveId, minutes, asking, silentMs, upload]);

  // Hitung mundur pertanyaan
  useEffect(() => {
    if (!asking) return;
    if (left <= 0) {
      setAsking(false);
      upload('prompt').finally(() => absentRef.current());
      return;
    }
    const t = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [asking, left, upload]);

  const touch = useCallback(() => {
    lastTouch.current = Date.now();
  }, []);
  const answer = useCallback(() => {
    lastTouch.current = Date.now();
    setAsking(false);
  }, []);

  return { asking, left, touch, answer };
}
