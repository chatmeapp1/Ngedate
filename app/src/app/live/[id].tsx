import { LinearGradient } from 'expo-linear-gradient';
import { useKeepScreenOn } from '@/lib/keepAwake';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Image } from 'expo-image';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Keyboard, KeyboardAvoidingView, PanResponder, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from '@/components/I18nText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GiftSheet } from '@/components/GiftSheet';
import { LiveChallengeList } from '@/components/LiveChallengeList';
import { LiveNotePill } from '@/components/LiveNotePill';
import { LiveWaViewer } from '@/components/LiveWa';
import { LiveTicketGate } from '@/components/LiveTicketGate';
import { LiveQuickGift } from '@/components/LiveQuickGift';
import { LuckyBoxReveal } from '@/components/LuckyBoxReveal';
import { LuckyTicker } from '@/components/LuckyTicker';
import { LuckySummary } from '@/components/LuckySummary';
import { LuckyWinFx } from '@/components/LuckyWinFx';
import { LiveJoinBanner } from '@/components/LiveJoinBanner';
import { LiveLoading } from '@/components/LiveLoading';
import { LiveViewers } from '@/components/LiveViewers';
import { LiveStatsRow } from '@/components/LiveStatsRow';
import { LiveChatPanel } from '@/components/LiveChatPanel';
import { LiveHostBar } from '@/components/LiveHostBar';
import { LiveRoomTools } from '@/components/LiveRoomTools';
import { ViewerGuestSeat } from '@/components/LiveGuestSeat';
import { GameList } from '@/components/GameList';
import { ParkGame } from '@/components/ParkGame';
import { holdLowQuality, setViewerHd, setViewerMuted, setViewerSaveData } from '@/lib/agoraLive';
import { useLiveTools } from '@/lib/liveTools';
import { useAuth } from '@/context/auth';
import { useNoCapture } from '@/lib/noCapture';
import { LiveMysteryViewer, mysteryPixel } from '@/components/LiveMystery';
import { AgoraOpponentView, AgoraRemoteView, hasAgora } from '@/lib/agoraLive';
import { hasLiveKit, LiveKitOpponentView, LiveKitRemoteView } from '@/lib/livekitLive';
import { PkOverlay } from '@/components/PkStage';
import { pkLayout } from '@/lib/pk';
import { api, getServerUrl } from '@/lib/api';
import type { Gift, LiveItem } from '@/lib/types';
import { useLiveRoom } from '@/lib/useLiveRoom';
import { closeMiniLive, openMiniLive } from '@/lib/miniLive';

/** Pemutar siaran: video LL-HLS di belakang, obrolan live di depan. */
// Level minimal penonton untuk ikon game; angka sebenarnya dari server (panel admin: game_min_level), bawaan 2
const GAME_MIN_LEVEL = 2;

export default function LiveRoom() {
  useKeepScreenOn();
  const { id, avatar } = useLocalSearchParams<{ id: string; avatar?: string }>();
  const liveId = Number(id);
  const insets = useSafeAreaInsets();
  const { height: winH, width: winW } = useWindowDimensions();
  const { user } = useAuth();
  // Pengguna biasa tidak bisa screenshot / rekam layar di sini (host & admin tetap bisa)
  useNoCapture(user?.role === 'user' || user?.role === 'host', 'live');
  const canPark = user?.role === 'user' && (user.membership?.level ?? 0) >= (user.membership?.gameMinLevel ?? GAME_MIN_LEVEL);
  const { detail: d, failed, ended, viewers, viewerList, viewerUnit, stats, chat, giftNotes, joinQueue, doneJoin, rejoin } = useLiveRoom(Number.isFinite(liveId) ? liveId : null);
  // Membuka room penuh: jendela kecil (kalau ada) ditutup supaya tidak ada dua koneksi sekaligus
  useEffect(() => {
    closeMiniLive();
  }, []);
  // Video lewat RTC (Agora atau LiveKit) yang bisa diputar APK ini
  const lkJoin = d?.livekit && hasLiveKit() ? d.livekit : null;
  const agJoin = !lkJoin && d?.agora && hasAgora() ? d.agora : null;
  const rtcOn = !!(lkJoin || agJoin);
  // Layar tunggu terlalu lama: tampilkan alasannya (mis. app belum mendukung server live baru, atau gagal tersambung)
  const [lkStatus, setLkStatus] = useState('');
  const [waitLong, setWaitLong] = useState(false);
  useEffect(() => {
    setWaitLong(false);
    const t = setTimeout(() => setWaitLong(true), 7000);
    return () => clearTimeout(t);
  }, [liveId]);
  const loadNote =
    d?.livekit && !hasLiveKit()
      ? 'Perbarui aplikasi ke versi terbaru untuk menonton siaran ini'
      : waitLong
        ? lkJoin
          ? `Video belum tampil: ${lkStatus || 'menyambung'}`
          : !rtcOn && !d?.playbackUrl
            ? 'Video belum tersedia di aplikasi ini'
            : null
        : null;
  // Host Misteri: jendela kecil dimatikan (video di jendela kecil tidak dipixel)
  const canMini = rtcOn && !ended && !d?.locked && !(d?.mystery && !d.mystery.revealed);
  const minimize = () => {
    if (!d || !canMini) return;
    openMiniLive({ liveId, hostId: d.host.id, name: d.host.displayName, avatar: d.host.avatarUrl || avatar || null });
    router.back();
  };
  const [kbShown, setKbShown] = useState(false);
  const [agoraVideo, setAgoraVideo] = useState(false);
  const [giftOpen, setGiftOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [gameOpen, setGameOpen] = useState(false);
  const [gameKey, setGameKey] = useState<'park' | 'gem' | 'patti' | 'luck' | 'slots' | 'candy'>('park');
  const [gameListOpen, setGameListOpen] = useState(false);
  const tools = useLiveTools();
  const [pick, setPick] = useState<{ giftId: number; requestId: number } | null>(null);
  const [quick, setQuick] = useState<{ gift: Gift; count: number; at: number } | null>(null);

  // Geser ke atas/bawah: pindah ke siaran live lain (daftar live yang sedang berlangsung)
  const [lives, setLives] = useState<LiveItem[]>([]);
  useEffect(() => {
    let alive = true;
    api
      .get<LiveItem[]>('/api/live')
      .then((r) => alive && setLives(r))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [liveId, ended]);
  useEffect(() => {
    setAgoraVideo(false);
    setHlsReady(false);
  }, [liveId]);
  const others = useMemo(() => lives.filter((l) => l.id !== liveId), [lives, liveId]);
  const go = (dir: 1 | -1) => {
    if (!others.length) return;
    const at = lives.findIndex((l) => l.id === liveId);
    const target = at >= 0 ? lives[(at + dir + lives.length) % lives.length] : dir === 1 ? others[0] : others[others.length - 1];
    router.replace({ pathname: '/live/[id]', params: { id: String(target.id), avatar: target.host.avatarUrl ?? '' } });
  };
  const goRef = useRef(go);
  goRef.current = go;
  const swipe = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dy) > 12 && Math.abs(g.dy) > Math.abs(g.dx) * 1.4,
      onPanResponderRelease: (_e, g) => {
        if (g.dy < -60 && Math.abs(g.dy) > Math.abs(g.dx)) goRef.current(1);
        else if (g.dy > 60 && Math.abs(g.dy) > Math.abs(g.dx)) goRef.current(-1);
      },
    })
  ).current;
  // Layar bersih: geser ke kiri menyembunyikan semua UI kecuali video; geser ke kanan menampilkannya lagi
  const [clean, setClean] = useState(false);
  const ui = useRef(new Animated.Value(1)).current;
  const setCleanTo = useRef((v: boolean) => {
    setClean(v);
    Animated.timing(ui, { toValue: v ? 0 : 1, duration: 180, useNativeDriver: true }).start();
  }).current;
  const cleanRef = useRef(false);
  cleanRef.current = clean;
  const hSwipe = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > 14 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
      onPanResponderRelease: (_e, g) => {
        if (g.dx < -50 && !cleanRef.current) setCleanTo(true);
        else if (g.dx > 50 && cleanRef.current) setCleanTo(false);
      },
    })
  ).current;
  useEffect(() => {
    if (ended) setCleanTo(false);
  }, [ended, setCleanTo]);
  const [hlsReady, setHlsReady] = useState(false);

  const url = d?.playbackUrl ? `${getServerUrl() ?? ''}${d.playbackUrl}` : null;
  const player = useVideoPlayer(url ? { uri: url } : null, (p) => {
    p.loop = false;
    p.play();
  });

  // Alat ruangan: suara & hemat data (Agora lewat modul, HLS lewat pemutar)
  useEffect(() => {
    setViewerMuted(tools.muted);
    try {
      player.muted = tools.muted;
    } catch {
      /* pemutar belum siap */
    }
  }, [tools.muted, player, url]);
  useEffect(() => {
    setViewerSaveData(tools.saveData);
  }, [tools.saveData]);
  useEffect(() => {
    setViewerHd(tools.hd);
  }, [tools.hd]);
  // Keluar dari ruangan: kembalikan ke normal supaya tidak terbawa ke siaran/app lain
  useEffect(
    () => () => {
      setViewerMuted(false);
      setViewerSaveData(false);
      setViewerHd(false);
    },
    []
  );

  useEffect(() => {
    if (!url) return;
    const sub = player.addListener('statusChange', (e: { status: string }) => setHlsReady(e.status === 'readyToPlay'));
    return () => sub.remove();
  }, [player, url]);

  useEffect(() => {
    const a = Keyboard.addListener('keyboardDidShow', () => setKbShown(true));
    const b = Keyboard.addListener('keyboardDidHide', () => setKbShown(false));
    return () => {
      a.remove();
      b.remove();
    };
  }, []);

  // Battle PK: tampil bila PK sedang berjalan (atau baru selesai, untuk menampilkan hasil)
  const pk = d?.pk && d.pk.status !== 'invited' && (hasAgora() || hasLiveKit()) ? d.pk : null;
  const pkL = pk ? pkLayout(winW, insets.top + 86) : null;
  // PK: dua video setengah layar; pakai aliran kecil host juga supaya HP tidak berat (tidak patah-patah)
  const pkOn = pk?.status === 'active';
  useEffect(() => (pkOn ? holdLowQuality() : undefined), [pkOn]);

  if (failed) {
    return (
      <View style={[s.center, { backgroundColor: '#000' }]}>
        <Text style={s.endText}>Siaran tidak ditemukan</Text>
        <Pressable onPress={() => router.back()} style={s.endBtn}>
          <Text style={s.endBtnText}>Kembali</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView {...hSwipe.panHandlers} style={{ flex: 1, backgroundColor: '#000' }} behavior="padding" enabled={false}>
      {pkL ? <LinearGradient pointerEvents="none" colors={['#0B0716', '#120A22', '#0B0716']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={StyleSheet.absoluteFill} /> : null}
      {d && rtcOn && !ended ? (
        <View pointerEvents="none" style={pkL ? { position: 'absolute', overflow: 'hidden', ...pkL.vLeft } : StyleSheet.absoluteFill}>
          {lkJoin ? (
            <LiveKitRemoteView join={lkJoin} onVideo={setAgoraVideo} onStatus={setLkStatus} blur={!!d.locked} pixel={d.host.id !== user?.id ? mysteryPixel(d.mystery) : 0} />
          ) : agJoin ? (
            <AgoraRemoteView join={agJoin} hostUid={d.host.id} onVideo={setAgoraVideo} blur={!!d.locked} pixel={d.host.id !== user?.id ? mysteryPixel(d.mystery) : 0} />
          ) : null}
        </View>
      ) : null}
      {/* Battle PK: video host lawan di sebelah kanan */}
      {pkL && pk?.status === 'active' && (pk.right.livekit || pk.right.agora) && !ended ? (
        <View pointerEvents="none" style={{ position: 'absolute', overflow: 'hidden', ...pkL.vRight }}>
          {pk.right.livekit && hasLiveKit() ? (
            <LiveKitOpponentView join={pk.right.livekit} audio />
          ) : pk.right.agora && hasAgora() ? (
            <AgoraOpponentView join={pk.right.agora} hostUid={pk.right.hostId} audio />
          ) : null}
        </View>
      ) : null}
      {pkL && pk && !ended ? <PkOverlay pk={pk} width={winW} top={pkL.clip.top} /> : null}
      {url && !ended ? <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} /> : null}
      {!ended && !(rtcOn ? agoraVideo : url ? hlsReady : false) ? <LiveLoading avatar={d?.host.mystery ? undefined : d?.host.avatarUrl || avatar} note={loadNote} /> : null}


      {/* Lapisan UI: bisa disembunyikan dengan geser ke kiri (layar bersih) */}
      <Animated.View pointerEvents={clean ? 'none' : 'box-none'} style={[StyleSheet.absoluteFill, { opacity: ui }]}>
      {/* Atas: host, jumlah penonton, tutup */}
      <View style={[s.top, { paddingTop: insets.top + 8 }]}>
        <LiveHostBar host={d?.host} title={d?.title} />
        <View style={{ flex: 1 }} />
        <LiveViewers liveId={liveId} count={viewers} list={viewerList} unit={viewerUnit} />
        {canMini ? (
          <Pressable onPress={minimize} hitSlop={10} style={s.close}>
            <Ionicons name="browsers-outline" size={19} color="#fff" />
          </Pressable>
        ) : null}
        <Pressable onPress={() => router.back()} hitSlop={10} style={s.close}>
          <Ionicons name="close" size={22} color="#fff" />
        </Pressable>
      </View>

      <LiveStatsRow stats={stats} top={insets.top + 62} />
      {/* Kursi tamu suara: hanya siaran LiveKit di APK yang mendukung, bukan saat PK / room tiket belum dibayar */}
      {lkJoin && !ended && !d?.locked && !pk && user && d && d.host.id !== user.id ? <ViewerGuestSeat liveId={liveId} initial={d.guest} myId={user.id} bottom="40%" hidden={kbShown} /> : null}
      {!ended && d?.challenges?.length ? (
        <LiveChallengeList
          items={d.challenges}
          top={insets.top + 76}
          onPick={d && user && d.host.id !== user.id && !d.locked ? (c) => { setPick({ giftId: c.giftId, requestId: 0 }); setGiftOpen(true); } : undefined}
        />
      ) : null}
      {/* Saat tidak ada video: area geser di tengah layar (tidak menutupi obrolan) */}
      {!ended ? <View {...swipe.panHandlers} style={{ position: 'absolute', left: 0, right: 0, top: insets.top + 120, bottom: insets.bottom + 340 }} /> : null}

      {ended ? (
        <View {...swipe.panHandlers} style={[StyleSheet.absoluteFill, s.center, { backgroundColor: '#0B0714' }]}>
          {d?.host.avatarUrl || avatar ? <Image source={{ uri: (d?.host.avatarUrl || avatar) as string }} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={45} /> : null}
          <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.5)' }]} />
          <Ionicons name="videocam-off" size={44} color="#fff" />
          <Text style={s.endText}>{ended}</Text>
          <Pressable onPress={() => router.back()} style={s.endBtn}>
            <Text style={s.endBtnText}>Kembali</Text>
          </Pressable>
          {others.length ? (
            <View style={s.swipeHint} pointerEvents="none">
              <Ionicons name="chevron-up" size={22} color="rgba(255,255,255,0.85)" />
              <Text style={s.swipeText}>Geser ke atas untuk live lainnya</Text>
            </View>
          ) : null}
        </View>
      ) : null}

      {!ended ? <LiveNotePill note={d?.note} top={insets.top + 140} /> : null}
      {!ended && !d?.locked && d && user && d.host.id !== user.id ? <LiveMysteryViewer liveId={liveId} mystery={d.mystery} top={insets.top + 305} onGift={() => setGiftOpen(true)} /> : null}
      {!ended && !d?.locked && !pk && d && user && d.host.id !== user.id ? <LiveWaViewer liveId={liveId} target={d.waTarget} top={insets.top + 250} onGift={() => setGiftOpen(true)} /> : null}
      {ended ? null : <LiveChatPanel liveId={liveId} chat={chat} canSend={!ended && !d?.locked} bottomInset={kbShown ? 8 : insets.bottom + 8} kbListMax={pk ? 90 : undefined} listMax={pk ? 140 : undefined} onMore={() => setToolsOpen(true)} onGame={canPark ? () => setGameListOpen(true) : undefined} onOpenGame={canPark ? (g) => (setGameKey(g === 'Lucky Gem' ? 'gem' : g === 'Teen Pati' ? 'patti' : g === 'Luck 77' ? 'luck' : g === 'Slot 77' ? 'slots' : g === 'Sweet Candy' ? 'candy' : 'park'), setGameOpen(true)) : undefined} onGift={d && user && d.host.id !== user.id && !d.locked ? () => setGiftOpen(true) : undefined} footer={<LuckySummary />} />}
      {!ended && !tools.noNotify ? <LiveJoinBanner events={joinQueue} onDone={doneJoin} bottom={insets.bottom + 300} /> : null}
      {!ended && !tools.noNotify ? <LuckyTicker liveId={liveId} bottom={insets.bottom + 290} /> : null}
      {!ended && quick && !giftOpen ? <LiveQuickGift key={quick.at} liveId={liveId} gift={quick.gift} step={quick.count} bottom={insets.bottom + 235} onGone={() => setQuick(null)} /> : null}
      </Animated.View>
      {/* Room tiket belum dibayar: kartu kecil di tengah, video tetap buram di belakang, obrolan & penonton terlihat */}
      {d?.locked && !ended ? <LiveTicketGate detail={d} onPaid={rejoin} /> : null}
      {!ended ? <LuckyWinFx /> : null}
      {!ended ? <LuckyBoxReveal /> : null}
      {gameListOpen && !ended ? <GameList onClose={() => setGameListOpen(false)} onPick={(k) => (setGameListOpen(false), setGameKey(k === 'gem' ? 'gem' : k === 'patti' ? 'patti' : k === 'luck' ? 'luck' : k === 'slots' ? 'slots' : k === 'candy' ? 'candy' : 'park'), setGameOpen(true))} /> : null}
      {gameOpen && !ended ? <ParkGame game={gameKey} liveId={liveId} onClose={() => setGameOpen(false)} /> : null}
      <LiveRoomTools visible={toolsOpen} onClose={() => setToolsOpen(false)} hostId={d?.host.id} hostName={d?.host.displayName} onClearScreen={() => setCleanTo(true)} />
      <GiftSheet visible={giftOpen} onClose={() => { setGiftOpen(false); setPick(null); }} preselect={pick} liveId={liveId} hostName={d?.host.displayName} onQuickGift={(gift, count) => setQuick({ gift, count, at: Date.now() })} />
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 },
  top: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12 },
  hostPill: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(0,0,0,0.4)', borderRadius: 24, paddingRight: 14, padding: 4 },
  hostName: { color: '#fff', fontWeight: '500', fontSize: 12 },
  hostSub: { color: 'rgba(255,255,255,0.8)', fontSize: 10, fontWeight: '400' },
  views: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(0,0,0,0.4)', paddingHorizontal: 10, height: 28, borderRadius: 14 },
  viewsText: { color: '#fff', fontWeight: '400', fontSize: 11 },
  close: { width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(0,0,0,0.4)', alignItems: 'center', justifyContent: 'center' },
  swipeHint: { position: 'absolute', bottom: 70, alignItems: 'center', gap: 2 },
  swipeText: { color: 'rgba(255,255,255,0.85)', fontSize: 12, fontWeight: '400' },
  endText: { color: '#fff', fontSize: 14, fontWeight: '400' },
  endBtn: { backgroundColor: '#8B5CF6', borderRadius: 22, paddingHorizontal: 26, height: 42, alignItems: 'center', justifyContent: 'center' },
  endBtnText: { color: '#fff', fontWeight: '500', fontSize: 13 },
});
