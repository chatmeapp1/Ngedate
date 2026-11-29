import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { emitRealtime, onRealtime, onRealtimeConnect } from '@/lib/realtime';
import type { LiveChatMessage, LiveDetail, LiveViewer } from '@/lib/types';

export const ENDED_TEXT: Record<string, string> = {
  host: 'Live telah berakhir',
  admin: 'Live dihentikan oleh admin',
  dropped: 'Siaran terputus',
  timeout: 'Live telah berakhir',
  limit: 'Siaran dihentikan karena mencapai batas durasi',
};

/**
 * Keadaan sebuah room live (dipakai penonton dan host): detail siaran, jumlah penonton, obrolan, dan status berakhir.
 * Masuk room socket selama dipakai (juga saat menyambung ulang) dan keluar saat dilepas. liveId null = belum aktif.
 */
export function useLiveRoom(liveId: number | null) {
  const [detail, setDetail] = useState<LiveDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [ended, setEnded] = useState<string | null>(null);
  const [viewers, setViewers] = useState(0);
  const [chat, setChat] = useState<LiveChatMessage[]>([]);
  const [tick, setTick] = useState(0);
  const [viewerList, setViewerList] = useState<LiveViewer[]>([]);
  const gotCount = useRef(false); // hitungan dari event socket lebih baru daripada hasil load()

  const load = useCallback(async () => {
    if (liveId == null) return;
    try {
      const r = await api.get<LiveDetail>(`/api/live/${liveId}`);
      setDetail(r);
      setViewers((v) => (gotCount.current ? v : r.viewers));
      setChat(r.chat);
      if (r.status === 'ended') setEnded(ENDED_TEXT[r.endedReason ?? 'host'] ?? ENDED_TEXT.host);
    } catch {
      setFailed(true);
    }
  }, [liveId]);

  useEffect(() => {
    gotCount.current = false;
    setDetail(null);
    setChat([]);
    setEnded(null);
    setFailed(false);
    load();
  }, [load]);

  // Daftar penonton: diambil ulang saat jumlah berubah dan tiap 10 detik (jumlah ikut dikoreksi dari server)
  useEffect(() => {
    if (liveId == null || !Number.isFinite(liveId) || ended) return;
    let alive = true;
    const t = setTimeout(() => {
      api
        .get<{ count: number; viewers: LiveViewer[] }>(`/api/live/${liveId}/viewers`)
        .then((r) => {
          if (!alive) return;
          setViewerList(r.viewers);
          setViewers(r.count);
        })
        .catch(() => {});
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [liveId, viewers, ended, tick]);
  useEffect(() => {
    if (liveId == null) return;
    const i = setInterval(() => setTick((n) => n + 1), 10000);
    return () => clearInterval(i);
  }, [liveId]);

  useEffect(() => {
    if (liveId == null || !Number.isFinite(liveId)) return;
    const join = () => emitRealtime('live:join', { id: liveId });
    join();
    const off = [
      onRealtimeConnect(() => {
        join();
        load();
      }),
      onRealtime<{ id: number; count: number }>('live:viewers', (e) => {
        if (e.id !== liveId) return;
        gotCount.current = true;
        setViewers(e.count);
      }),
      onRealtime<{ id: number; title: string }>('live:title', (e) => e.id === liveId && setDetail((d) => (d ? { ...d, title: e.title } : d))),
      onRealtime<{ id: number; message: LiveChatMessage }>('live:chat', (e) => {
        if (e.id !== liveId) return;
        setChat((cur) => [...cur.slice(-79), e.message]);
      }),
      onRealtime<{ id: number; reason: string }>('live:ended', (e) => e.id === liveId && setEnded(ENDED_TEXT[e.reason] ?? ENDED_TEXT.host)),
    ];
    return () => {
      emitRealtime('live:leave', { id: liveId });
      off.forEach((f) => f());
    };
  }, [liveId, load]);

  return { detail, failed, ended, viewers, viewerList, chat, reload: load };
}
