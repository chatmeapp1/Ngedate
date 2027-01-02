import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/context/auth';
import { api } from '@/lib/api';
import { playGift } from '@/lib/giftFx';
import { giftVideosFor, prefetchGiftVideos } from '@/lib/giftCache';
import { emitRealtime, isRealtimeConnected, onRealtime, onRealtimeConnect } from '@/lib/realtime';
import type { PkState } from '@/lib/pk';
import type { LiveChatMessage, LiveDetail, LiveHost, LiveJoinEvent, LiveMystery, LiveStats, LiveViewer } from '@/lib/types';

/** Pemberitahuan gift singkat di layar live. value: diamond (host) atau koin (penonton). */
export interface GiftNote {
  key: string;
  from: string;
  name: string;
  icon: string | null;
  imageUrl: string | null;
  count: number;
  value: { diamonds: number } | { coins: number };
}

/** Rincian gift yang dikirim server */
export interface GiftInfo {
  id: number;
  name: string;
  icon: string | null;
  imageUrl: string | null;
  animationUrl: string | null;
  animationBlend: boolean;
  animationAlphaUrl?: string | null;
  animationAlphaLayout?: string | null;
  soundUrl: string | null;
  category: string;
  price: number;
  /** Lucky Gift: hanya banner + angka combo, tanpa efek berjatuhan */
  jackpot?: boolean;
  count?: number;
  hostIncome?: number;
}

export const ENDED_TEXT: Record<string, string> = {
  host: 'Live telah berakhir',
  admin: 'Live dihentikan oleh admin',
  dropped: 'Siaran terputus',
  timeout: 'Live telah berakhir',
  limit: 'Siaran dihentikan karena mencapai batas durasi',
  absent: 'Siaran diakhiri karena host tidak ada di tempat',
  blocked: 'Kamu tidak bisa lagi masuk ke room ini',
};

/**
 * Keadaan sebuah room live (dipakai penonton dan host): detail siaran, jumlah penonton, obrolan, dan status berakhir.
 * Masuk room socket selama dipakai (juga saat menyambung ulang) dan keluar saat dilepas. liveId null = belum aktif.
 */
export function useLiveRoom(liveId: number | null) {
  const { user } = useAuth();
  const myId = user?.id;
  const [detail, setDetail] = useState<LiveDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [ended, setEnded] = useState<string | null>(null);
  const [viewers, setViewers] = useState(0);
  const [chat, setChat] = useState<LiveChatMessage[]>([]);
  const oldChat = useRef(new Set<LiveChatMessage['id']>());
  const [tick, setTick] = useState(0);
  const [viewerList, setViewerList] = useState<LiveViewer[]>([]);
  const [viewerUnit, setViewerUnit] = useState<'coin' | 'diamond'>('coin');
  const [stats, setStats] = useState<LiveStats | null>(null);
  const [giftNotes, setGiftNotes] = useState<GiftNote[]>([]);
  const [joinQueue, setJoinQueue] = useState<LiveJoinEvent[]>([]);
  const myIsHost = useRef(false);
  myIsHost.current = user?.role === 'host';
  const seenJoins = useRef(new Set<string>());
  const seenGifts = useRef(new Set<string>()); // id gift yang sudah ditampilkan (cegah ulang)
  const firstLoad = useRef(true);
  const detailRef = useRef<LiveDetail | null>(null);
  detailRef.current = detail;
  const pkClear = useRef<ReturnType<typeof setTimeout>>(undefined);
  const gotCount = useRef(false); // hitungan dari event socket lebih baru daripada hasil load()

  // Tampilkan sebuah gift: pil pemberitahuan di layar live + animasi global (kecuali gift milik sendiri; pengirim sudah memutarnya)
  const showGift = (key: string, fromId: number, fromName: string, g: GiftInfo & { count: number }, hostIncome: number, fromAvatar?: string | null) => {
    if (seenGifts.current.has(`shown:${key}`)) return;
    seenGifts.current.add(`shown:${key}`);
    seenGifts.current.add(key);
    const note: GiftNote = { key, from: fromName, name: g.name, icon: g.icon, imageUrl: g.imageUrl, count: g.count, value: myIsHost.current ? { diamonds: hostIncome } : { coins: g.price * g.count } };
    setGiftNotes((cur) => [...cur.filter((n) => n.key !== key), note].slice(-3));
    setTimeout(() => setGiftNotes((cur) => cur.filter((n) => n.key !== key)), 5000);
    if (fromId === myId) return;
    playGift({
      messageId: `live${key}`,
      fromAvatar,
      giftId: g.id,
      name: g.name,
      icon: g.icon,
      imageUrl: g.imageUrl,
      videoUrl: g.animationUrl,
      soundUrl: g.soundUrl,
      blend: g.animationBlend,
      alphaUrl: g.animationAlphaUrl,
      alphaLayout: g.animationAlphaLayout,
      dim: true,
      dimAlpha: 0.6,
      count: g.count,
      price: g.price,
      category: g.category,
      hostIncome: myIsHost.current ? hostIncome : null,
      bannerOnly: !!g.jackpot,
      from: fromName,
    });
  };

  // Baris "Nama bergabung" di obrolan; pengguna VIP juga memicu efek masuk
  const announceJoin = (e: { key: string; user: LiveJoinEvent['user'] }) => {
    seenJoins.current.add(e.key);
    const line: LiveChatMessage = { id: `join-${e.key}`, at: new Date().toISOString(), body: 'bergabung', join: true, user: { id: e.user.id, displayName: e.user.displayName, avatarUrl: e.user.avatarUrl, role: 'user', isHost: false, level: e.user.level ?? 0, vip: e.user.vip } };
    setChat((cur) => [...cur.slice(-79), line]);
    if (e.user.vip > 0) setJoinQueue((q) => [...q.filter((j) => j.key !== e.key).slice(-4), { key: e.key, user: e.user }]);
  };

  const load = useCallback(async () => {
    if (liveId == null) return;
    try {
      const r = await api.get<LiveDetail>(`/api/live/${liveId}`);
      setDetail(r);
      setViewers((v) => (gotCount.current ? v : r.viewers));
      // Pesan lama (sebelum kita masuk) tidak ditampilkan: obrolan mulai bersih. Host tetap melihat semuanya.
      const isHost = r.host?.id === myId;
      if (firstLoad.current && !isHost) for (const m of r.chat) oldChat.current.add(m.id);
      setChat(isHost ? r.chat : r.chat.filter((m) => !oldChat.current.has(m.id)));
      // Gift yang terlewat saat koneksi terputus (app dikecilkan lalu dibuka lagi): tampilkan sekarang
      const missed = r.chat.filter((m) => m.giftInfo && !seenGifts.current.has(m.id));
      for (const m of r.chat) seenGifts.current.add(m.id);
      if (!firstLoad.current) {
        for (const m of missed.filter((x) => Date.now() - new Date(x.at).getTime() < 10 * 60_000).slice(-5)) {
          const gi = m.giftInfo!;
          showGift(m.id, m.user.id, m.user.displayName, gi, gi.hostIncome ?? 0, m.user.avatarUrl);
        }
      }
      // Yang bergabung saat koneksi terputus (mis. app host dikecilkan): tampilkan sekarang bila masih baru
      for (const j of r.joins ?? []) {
        if (seenJoins.current.has(j.key)) continue;
        seenJoins.current.add(j.key);
        if (!firstLoad.current && Date.now() - new Date(j.at).getTime() < 30_000) announceJoin(j);
      }
      firstLoad.current = false;
      if (r.status === 'ended') setEnded(ENDED_TEXT[r.endedReason ?? 'host'] ?? ENDED_TEXT.host);
    } catch {
      setFailed(true);
    }
  }, [liveId]);

  // Simpan video gift di HP sejak masuk room, supaya gift panjang tetap tayang walau internet lambat
  useEffect(() => {
    api
      .get<{ animationUrl: string | null; animationAlphaUrl?: string | null; animationAlphaLayout?: string | null }[]>('/api/gifts')
      .then((g) => prefetchGiftVideos(giftVideosFor(g)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    gotCount.current = false;
    firstLoad.current = true;
    seenGifts.current = new Set();
    seenJoins.current = new Set();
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
        .get<{ count: number; unit?: 'coin' | 'diamond'; viewers: LiveViewer[] }>(`/api/live/${liveId}/viewers`)
        .then((r) => {
          if (!alive) return;
          setViewerList(r.viewers);
          setViewerUnit(r.unit ?? 'coin');
          setViewers(r.count);
        })
        .catch(() => {});
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [liveId, viewers, ended, tick]);
  // Peringkat jam & total diamond host: diperbarui tiap 20 detik dan tiap ada gift (dibatasi 4 detik sekali)
  useEffect(() => {
    if (liveId == null || !Number.isFinite(liveId) || ended) return;
    let alive = true;
    let last = 0;
    const pull = () => {
      if (Date.now() - last < 4000) return;
      last = Date.now();
      api
        .get<LiveStats>(`/api/live/${liveId}/stats`)
        .then((r) => alive && setStats(r))
        .catch(() => {});
    };
    pull();
    const i = setInterval(pull, 20000);
    const off = onRealtime<{ id: number }>('live:gift', (e) => e.id === liveId && setTimeout(pull, 1500));
    return () => {
      alive = false;
      clearInterval(i);
      off();
    };
  }, [liveId, ended]);

  useEffect(() => {
    if (liveId == null) return;
    const i = setInterval(() => setTick((n) => n + 1), 10000);
    return () => clearInterval(i);
  }, [liveId]);

  useEffect(() => {
    if (liveId == null || !Number.isFinite(liveId)) return;
    // Membuka layar siaran = bergabung (diumumkan ke room, fresh); sambung ulang otomatis sesudahnya tidak diumumkan lagi.
    // Bila koneksi belum tersambung saat layar dibuka, pengumuman dikirim begitu tersambung.
    let announced = false;
    const join = (then?: () => void) => {
      // load() sesudah server memasukkan kita ke room, supaya pesan di antara keduanya tidak terlewat
      let done = false;
      const once = () => {
        if (done || !then) return;
        done = true;
        then();
      };
      emitRealtime('live:join', { id: liveId, fresh: !announced }, then ? once : undefined);
      if (then) setTimeout(once, 3000); // server lama / galat: tetap muat ulang
      announced = true;
    };
    if (isRealtimeConnected()) join();
    const off = [
      onRealtimeConnect(() => {
        join(() => load());
      }),
      onRealtime<{ id: number; count: number }>('live:viewers', (e) => {
        if (e.id !== liveId) return;
        gotCount.current = true;
        setViewers(e.count);
      }),
      // Host mengunci room (tiket): dikeluarkan dari room, muat ulang detail supaya layar tiket muncul
      onRealtime<{ id: number }>('live:locked', (e) => {
        if (e.id !== liveId) return;
        load();
        emitRealtime('live:join', { id: liveId, fresh: false }); // tetap melihat obrolan & penonton sebagai pratinjau
      }),
      onRealtime<{ id: number; note: { text: string; until: string | null } | null }>('live:note', (e) => e.id === liveId && setDetail((d) => (d ? { ...d, note: e.note } : d))),
      // Host Misteri: progres / tahap baru; saat terbuka, identitas host asli ikut dikirim
      onRealtime<LiveMystery & { id: number; host: LiveHost | null; top: { id: number; displayName: string } | null }>('live:mystery', (e) => {
        if (e.id !== liveId) return;
        const { id: _i, host, top: _t, ...m } = e;
        setDetail((d) => (d ? { ...d, mystery: m, host: host ? { ...d.host, ...host, mystery: false } : d.host } : d));
      }),
      onRealtime<{ id: number; target: number | null }>('live:wa', (e) => e.id === liveId && setDetail((d) => (d ? { ...d, waTarget: e.target } : d))),
      onRealtime<{ id: number; title: string }>('live:title', (e) => e.id === liveId && setDetail((d) => (d ? { ...d, title: e.title } : d))),
      // Gift dari penonton lain: animasi ikut diputar di layar semua orang di room (pengirim sudah memutarnya sendiri)
      onRealtime<{ id: number; key: string; from: { id: number; displayName: string; avatarUrl?: string | null }; count: number; hostIncome: number; gift: GiftInfo }>('live:gift', (e) => {
        if (e.id !== liveId) return;
        showGift(e.key, e.from.id, e.from.displayName, { ...e.gift, count: e.count }, e.hostIncome, e.from.avatarUrl);
      }),
      // Penonton bergabung: baris "Nama bergabung" di obrolan; pengguna VIP juga memicu efek masuk
      onRealtime<{ id: number; key: string } & Pick<LiveJoinEvent, 'user'>>('live:joined', (e) => {
        if (e.id !== liveId || seenJoins.current.has(e.key)) return;
        announceJoin(e);
      }),
      onRealtime<{ id: number; message: LiveChatMessage }>('live:chat', (e) => {
        if (e.id !== liveId) return;
        setChat((cur) => [...cur.slice(-79), e.message]);
      }),
      // Battle PK: status/skor berubah. Saat PK baru mulai, muat ulang detail untuk mendapat token channel lawan.
      onRealtime<{ id: number; pk: PkState }>('live:pk', (e) => {
        if (e.id !== liveId) return;
        const hadToken = !!detailRef.current?.pk?.right.agora;
        setDetail((d) => (d ? { ...d, pk: { ...e.pk, right: { ...e.pk.right, agora: e.pk.right.agora ?? d.pk?.right.agora } } } : d));
        if (e.pk.status === 'active' && !hadToken) load();
        if (e.pk.status === 'ended') {
          clearTimeout(pkClear.current);
          pkClear.current = setTimeout(() => setDetail((d) => (d ? { ...d, pk: null } : d)), 8000);
        }
      }),
      // Diblokir host: dikeluarkan dari room
      onRealtime<{ id: number }>('live:blocked', (e) => e.id === liveId && setEnded(ENDED_TEXT.blocked)),
      onRealtime<{ id: number; reason: string }>('live:ended', (e) => e.id === liveId && setEnded(ENDED_TEXT[e.reason] ?? ENDED_TEXT.host)),
    ];
    return () => {
      emitRealtime('live:leave', { id: liveId });
      off.forEach((f) => f());
    };
  }, [liveId, load]);

  const doneJoin = useCallback((key: string) => setJoinQueue((q) => q.filter((j) => j.key !== key)), []);
  // Setelah membeli tiket: bergabung ke room (yang tadinya ditolak) dan muat ulang detail penuh
  const rejoin = useCallback(async () => {
    if (liveId == null) return;
    emitRealtime('live:join', { id: liveId, fresh: true });
    await load();
  }, [liveId, load]);
  return { detail, failed, ended, viewers, viewerList, viewerUnit, stats, chat, giftNotes, joinQueue, doneJoin, reload: load, rejoin };
}
