import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@/components/I18nText';
import { LiveChatPanel } from '@/components/LiveChatPanel';
import { LiveHostBar } from '@/components/LiveHostBar';
import { LiveViewers } from '@/components/LiveViewers';
import { LiveStatsRow } from '@/components/LiveStatsRow';
import { LiveNotePill } from '@/components/LiveNotePill';
import { LiveJoinBanner } from '@/components/LiveJoinBanner';
import { LiveTicketGate } from '@/components/LiveTicketGate';
import { LiveRoomTools } from '@/components/LiveRoomTools';
import { LiveChallengeList } from '@/components/LiveChallengeList';
import { GiftSheet } from '@/components/GiftSheet';
import { LiveQuickGift } from '@/components/LiveQuickGift';
import { LuckySummary } from '@/components/LuckySummary';
import { LiveLoading } from '@/components/LiveLoading';
import { useLiveRoom } from '@/lib/useLiveRoom';
import { useLiveTools } from '@/lib/liveTools';
import { useAuth } from '@/context/auth';
import { api } from '@/lib/api';
import type { Gift } from '@/lib/types';

declare global {
  interface Window { AgoraRTC?: any; }
}

const AGORA_WEB_SDK = 'https://download.agora.io/sdk/release/AgoraRTC_N-4.24.10.js';

function loadAgoraWeb(): Promise<any> {
  if (typeof window === 'undefined') return Promise.reject(new Error('Agora Web hanya tersedia di browser.'));
  if (window.AgoraRTC) return Promise.resolve(window.AgoraRTC);
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-amora-agora-web]');
    const script = existing ?? document.createElement('script');
    const fail = () => reject(new Error('Gagal memuat Agora Web SDK. Periksa koneksi internet.'));
    script.addEventListener('load', () => window.AgoraRTC ? resolve(window.AgoraRTC) : fail(), { once: true });
    script.addEventListener('error', fail, { once: true });
    if (!existing) {
      script.src = AGORA_WEB_SDK;
      script.async = true;
      script.dataset.amoraAgoraWeb = '1';
      document.head.appendChild(script);
    }
  });
}

/** Viewer PWA memakai komponen Live Expo yang sama; hanya pemutar Agora yang khusus browser. */
export default function LiveRoomWeb() {
  const { id, avatar } = useLocalSearchParams<{ id: string; avatar?: string }>();
  const liveId = Number(id);
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const tools = useLiveTools();
  const { detail, failed, ended, viewers, viewerList, viewerUnit, stats, chat, joinQueue, doneJoin, rejoin } =
    useLiveRoom(Number.isFinite(liveId) ? liveId : null);
  const videoRef = useRef<HTMLDivElement | null>(null);
  const clientRef = useRef<any>(null);
  const [rtcReady, setRtcReady] = useState(false);
  const [rtcError, setRtcError] = useState('');
  const [giftOpen, setGiftOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [pick, setPick] = useState<{ giftId: number; requestId: number } | null>(null);
  const [quick, setQuick] = useState<{ gift: Gift; count: number; at: number } | null>(null);

  const leaveRtc = useCallback(async () => {
    const client = clientRef.current;
    clientRef.current = null;
    setRtcReady(false);
    if (!client) return;
    try {
      client.removeAllListeners?.();
      client.remoteUsers?.forEach((u: any) => {
        try { u.videoTrack?.stop(); u.audioTrack?.stop(); } catch { /* track already stopped */ }
      });
      await client.leave();
    } catch { /* already left */ }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let client: any = null;
    const join = async () => {
      if (!detail?.agora || ended || detail.locked) return;
      if (!detail.agora.token) {
        setRtcError('Token Agora untuk penonton tidak tersedia.');
        return;
      }
      setRtcError('Menghubungkan ke siaran Agora…');
      try {
        const AgoraRTC = await loadAgoraWeb();
        if (cancelled) return;
        client = AgoraRTC.createClient({ mode: 'live', codec: 'vp8' });
        clientRef.current = client;
        await client.setClientRole('audience');
        client.on('user-published', async (remoteUser: any, mediaType: 'audio' | 'video') => {
          try {
            await client.subscribe(remoteUser, mediaType);
            if (cancelled) return;
            if (mediaType === 'video' && videoRef.current && remoteUser.videoTrack) {
              remoteUser.videoTrack.play(videoRef.current);
              setRtcReady(true);
              setRtcError('');
            }
            if (mediaType === 'audio' && remoteUser.audioTrack) remoteUser.audioTrack.play();
          } catch (e) {
            setRtcError(e instanceof Error ? e.message : 'Gagal menerima media dari host.');
          }
        });
        client.on('user-unpublished', (_remoteUser: any, mediaType: 'audio' | 'video') => {
          if (mediaType === 'video') setRtcReady(false);
        });
        client.on('user-left', () => setRtcReady(false));
        await client.join(detail.agora.appId, detail.agora.channel, detail.agora.token, detail.agora.uid);
        if (cancelled) {
          await client.leave();
          return;
        }
        setRtcError('Terhubung. Menunggu video host…');
      } catch (e) {
        if (!cancelled) setRtcError(e instanceof Error ? e.message : 'Tidak dapat terhubung ke Agora.');
        if (client) {
          try { await client.leave(); } catch { /* ignore */ }
          if (clientRef.current === client) clientRef.current = null;
        }
      }
    };
    void join();
    return () => {
      cancelled = true;
      void leaveRtc();
    };
  }, [detail?.agora?.appId, detail?.agora?.channel, detail?.agora?.uid, detail?.agora?.token, detail?.locked, ended, leaveRtc]);

  useEffect(() => {
    if (!tools.muted) return;
    const client = clientRef.current;
    client?.remoteUsers?.forEach((u: any) => {
      try { u.audioTrack?.setVolume(0); } catch { /* ignore */ }
    });
  }, [tools.muted, rtcReady]);

  const openGift = () => {
    if (!detail || detail.host.id === user?.id || detail.locked) return;
    setGiftOpen(true);
  };

  if (failed) {
    return <View style={s.center}><Text style={s.message}>Siaran tidak ditemukan.</Text><Pressable onPress={() => router.back()} style={s.action}><Text style={s.actionText}>Kembali</Text></Pressable></View>;
  }

  return (
    <View style={s.page}>
      <View nativeID="amora-agora-viewer-video" ref={videoRef as any} style={s.video} />
      {!rtcReady && !ended ? (
        <View pointerEvents="none" style={s.loading}>
          <LiveLoading avatar={detail?.host.avatarUrl || avatar} />
          <View style={s.statusPill}>
            <ActivityIndicator color="#fff" size="small" />
            <Text style={s.statusText}>{rtcError || 'Memuat siaran…'}</Text>
          </View>
        </View>
      ) : null}
      {ended ? (
        <View style={s.center}>
          <Text style={s.message}>{ended}</Text>
          <Pressable onPress={() => router.back()} style={s.action}><Text style={s.actionText}>Kembali</Text></Pressable>
        </View>
      ) : null}

      <View style={[s.top, { paddingTop: insets.top + 8 }]}>
        <LiveHostBar host={detail?.host} title={detail?.title} />
        <View style={{ flex: 1 }} />
        <LiveViewers liveId={liveId} count={viewers} list={viewerList} unit={viewerUnit} />
        <Pressable onPress={() => router.back()} style={s.close}><Text style={s.closeText}>×</Text></Pressable>
      </View>
      <LiveStatsRow stats={stats} top={insets.top + 62} />
      {!ended && detail?.challenges?.length ? (
        <LiveChallengeList items={detail.challenges} top={insets.top + 76}
          onPick={detail && user && detail.host.id !== user.id && !detail.locked ? (c) => { setPick({ giftId: c.giftId, requestId: 0 }); setGiftOpen(true); } : undefined} />
      ) : null}
      {!ended ? <LiveNotePill note={detail?.note} top={insets.top + 140} /> : null}
      {!ended ? (
        <LiveChatPanel liveId={liveId} chat={chat} canSend={!detail?.locked} bottomInset={insets.bottom + 8}
          onMore={() => setToolsOpen(true)} onGift={openGift} footer={<LuckySummary />} />
      ) : null}
      {!ended && !tools.noNotify ? <LiveJoinBanner events={joinQueue} onDone={doneJoin} bottom={insets.bottom + 300} /> : null}
      {!ended && quick && !giftOpen ? <LiveQuickGift key={quick.at} liveId={liveId} gift={quick.gift} step={quick.count} bottom={insets.bottom + 235} onGone={() => setQuick(null)} /> : null}
      {detail?.locked && !ended ? <LiveTicketGate detail={detail} onPaid={rejoin} /> : null}
      <LiveRoomTools visible={toolsOpen} onClose={() => setToolsOpen(false)} hostId={detail?.host.id} hostName={detail?.host.displayName} onClearScreen={() => setToolsOpen(false)} />
      <GiftSheet visible={giftOpen} onClose={() => { setGiftOpen(false); setPick(null); }} preselect={pick}
        liveId={liveId} hostName={detail?.host.displayName}
        onQuickGift={(gift, count) => setQuick({ gift, count, at: Date.now() })} />
    </View>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, minHeight: '100%', backgroundColor: '#08060d', overflow: 'hidden' },
  video: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: '#08060d' },
  loading: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  statusPill: { position: 'absolute', bottom: 88, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20, backgroundColor: 'rgba(0,0,0,0.55)' },
  statusText: { color: '#fff', fontSize: 12 },
  top: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12 },
  close: { width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(0,0,0,0.48)', alignItems: 'center', justifyContent: 'center' },
  closeText: { color: '#fff', fontSize: 25, lineHeight: 29 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, backgroundColor: '#08060d' },
  message: { color: '#fff', fontSize: 14 },
  action: { backgroundColor: '#8B5CF6', borderRadius: 22, paddingHorizontal: 26, height: 42, alignItems: 'center', justifyContent: 'center' },
  actionText: { color: '#fff', fontWeight: '600', fontSize: 13 },
});
