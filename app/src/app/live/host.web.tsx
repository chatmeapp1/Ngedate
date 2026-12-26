import { createElement, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useAuth } from '@/context/auth';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LiveChatPanel } from '@/components/LiveChatPanel';
import { LiveViewers } from '@/components/LiveViewers';
import { LiveStatsRow } from '@/components/LiveStatsRow';
import { LiveNotePill } from '@/components/LiveNotePill';
import { LiveJoinBanner } from '@/components/LiveJoinBanner';
import { LiveChallengeList } from '@/components/LiveChallengeList';
import { GiftSheet } from '@/components/GiftSheet';
import { GameList } from '@/components/GameList';
import { LiveHostMenu } from '@/components/LiveHostMenu';
import { ChallengeEditor } from '@/components/ChallengeEditor';
import { LiveSummary } from '@/components/LiveSummary';
import { NO_BEAUTY, type ResolutionKey } from '@/lib/agoraLive';
import { LuckyTicker } from '@/components/LuckyTicker';
import { LuckySummaryHost } from '@/components/LuckySummary';
import { JeelizBeautyPreview } from '@/components/JeelizBeautyPreview.web';
import { useLiveRoom } from '@/lib/useLiveRoom';
import { api, errorMessage, getSiteUrl, imageForm } from '@/lib/api';
import { pickImage } from '@/lib/pickImage';
import type { AgoraJoinInfo, LiveIngest } from '@/lib/types';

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
    const fail = () => reject(new Error('Gagal memuat Agora Web SDK. Periksa koneksi internet lalu coba lagi.'));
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

export default function LiveHostWeb() {
  const { user, setUser } = useAuth();
  const insets = useSafeAreaInsets();
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [liveId, setLiveId] = useState<number | null>(null);
  const [status, setStatus] = useState('Aktifkan kamera untuk melihat pratinjau.');
  const [provider, setProvider] = useState<'agora' | 'mediamtx' | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [previewReady, setPreviewReady] = useState(false);
  const [policyOpen, setPolicyOpen] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);
  const [challengeOpen, setChallengeOpen] = useState(false);
  const [resolutionOpen, setResolutionOpen] = useState(false);
  const [resolution, setResolution] = useState<'hemat' | 'standar' | 'hd'>('standar');
  const [coverBusy, setCoverBusy] = useState(false);
  const [beautyOpen, setBeautyOpen] = useState(false);
  const [beautyStream, setBeautyStream] = useState<MediaStream | null>(null);
  const [beautyInputVideo, setBeautyInputVideo] = useState<HTMLVideoElement | null>(null);
  const [beautyEnabled, setBeautyEnabled] = useState(true);
  const [beautyCategory, setBeautyCategory] = useState<'skin' | 'face' | 'makeup'>('skin');
  const [beautyEffect, setBeautyEffect] = useState<'original' | 'natural' | 'bright' | 'tokyo' | 'makeup-natural' | 'makeup-peach' | 'makeup-pink' | 'makeup-glam'>('natural');
  const makeupKinds = ['lips','blush','contour','shadow','liner','lash','brow','eyeball'] as const;
  type MakeupKindWeb = typeof makeupKinds[number];
  const makeupLabels: Record<MakeupKindWeb,string> = { lips:'Lipstik', blush:'Perona pipi', contour:'Kontur', shadow:'Eyeshadow', liner:'Eyeliner', lash:'Bulu mata', brow:'Alis', eyeball:'Lensa mata' };
  const makeupPalettes: Record<MakeupKindWeb,{label:string;color:string}[]> = {
    lips:[{label:'Pink lembut',color:'#E8879A'},{label:'Peach',color:'#F08A7A'},{label:'Koral',color:'#F06A4E'},{label:'Oranye',color:'#F2602B'},{label:'Merah klasik',color:'#B3263B'}],
    blush:[{label:'Peach',color:'#F4A28C'},{label:'Mawar',color:'#E98AA2'},{label:'Stroberi',color:'#EE6F86'},{label:'Aprikot',color:'#F3A76E'}],
    contour:[{label:'Natural',color:'#C9A68A'},{label:'Segar',color:'#D8B79C'},{label:'Tegas',color:'#A98468'}],
    shadow:[{label:'Bunga',color:'#E3A0B5'},{label:'Senja',color:'#E48A5C'},{label:'Anggur',color:'#8E5B8F'},{label:'Smokey',color:'#6E5A55'}],
    liner:[{label:'Tipis',color:'#3A3030'},{label:'Sedang',color:'#2A2222'},{label:'Tebal',color:'#151010'}],
    lash:[{label:'Natural',color:'#4A3B36'},{label:'Lentik',color:'#3A2D29'},{label:'Lebat',color:'#2A201D'}],
    brow:[{label:'Natural',color:'#6B5042'},{label:'Lurus',color:'#5A4236'},{label:'Melengkung',color:'#4B362C'}],
    eyeball:[{label:'Cokelat',color:'#7A5233'},{label:'Hitam',color:'#2B2B2B'},{label:'Abu',color:'#8A8F98'},{label:'Biru',color:'#5C8FC8'},{label:'Hijau',color:'#6B9B73'}]
  };
  const [makeupKind, setMakeupKind] = useState<MakeupKindWeb>('lips');
  const [makeupSettings, setMakeupSettings] = useState<Partial<Record<MakeupKindWeb,{color:string;intensity:number}>>>({});
  const setMakeupValue = (kind: MakeupKindWeb, value: Partial<{color:string;intensity:number}> | null) => setMakeupSettings(prev => {
    const next = {...prev};
    if (value === null) delete next[kind];
    else next[kind] = {...(prev[kind] ?? {color: makeupPalettes[kind][0].color, intensity: 0.55}), ...value};
    return next;
  });
  const [roomMenuOpen, setRoomMenuOpen] = useState(false);
  const [giftListOpen, setGiftListOpen] = useState(false);
  const [gameListOpen, setGameListOpen] = useState(false);
  const [endConfirmOpen, setEndConfirmOpen] = useState(false);
  const [summaryId, setSummaryId] = useState<number | null>(null);
  const [muted, setMuted] = useState(false);
  const room = useLiveRoom(liveId);
  const handleBeautyReady = useCallback((stream: MediaStream) => setBeautyStream(stream), []);
  useEffect(() => { try { const saved = window.localStorage.getItem('amora.live.web.resolution'); if (saved === 'hemat' || saved === 'standar' || saved === 'hd') setResolution(saved); } catch { /* storage may be disabled */ } }, []);
  const [cameraFacing, setCameraFacing] = useState<'user' | 'environment'>('user');
  const [cameraDevices, setCameraDevices] = useState<any[]>([]);
  const clientRef = useRef<any>(null);
  const tracksRef = useRef<any[]>([]);
  const cameraSourceTrackRef = useRef<any>(null);
  const liveIdRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);

  const cleanupRtc = useCallback(async () => {
    const client = clientRef.current;
    clientRef.current = null;
    const tracks = tracksRef.current;
    tracksRef.current = [];
    tracks.forEach((track) => {
      try { track.stop(); track.close(); } catch { /* already closed */ }
    });
    const sourceCamera = cameraSourceTrackRef.current;
    cameraSourceTrackRef.current = null;
    if (sourceCamera && !tracks.includes(sourceCamera)) {
      try { sourceCamera.stop(); sourceCamera.close(); } catch { /* already closed */ }
    }
    if (client) {
      try { await client.leave(); } catch { /* already left */ }
    }
    setPreviewReady(false);
  }, []);

  const attachPreview = useCallback(() => {
    const camera = tracksRef.current.find((track) => track.trackMediaType === 'video') || tracksRef.current[1];
    const el = document.getElementById('amora-agora-web-preview');
    if (camera && el) {
      // Clear stale Agora preview nodes before attaching the active track.
      el.replaceChildren();
      el.style.overflow = 'hidden';
      camera.play(el);
      // Agora injects its own video element. On mobile browsers its intrinsic
      // 4:3 size can remain centered inside the portrait room after returning
      // from the Beauty screen, producing a narrow "cinema strip" preview.
      // Force the rendered video surface to fill the portrait preview.
      const fitVideo = () => {
        const videos = el.querySelectorAll('video');
        videos.forEach((video) => {
          video.style.position = 'absolute';
          video.style.inset = '0';
          video.style.width = '100%';
          video.style.height = '100%';
          video.style.maxWidth = 'none';
          video.style.maxHeight = 'none';
          // Fill the portrait live stage edge-to-edge. "contain" letterboxes
          // the 4:3 Agora camera frame and leaves large black bands on phones.
          video.style.objectFit = 'cover';
        });
        el.querySelectorAll<HTMLElement>('.agora_video_player').forEach((player) => {
          player.style.position = 'absolute';
          player.style.inset = '0';
          player.style.width = '100%';
          player.style.height = '100%';
          player.style.overflow = 'hidden';
        });
      };
      fitVideo();
      window.requestAnimationFrame(fitVideo);
      window.setTimeout(fitVideo, 120);
    }
  }, []);

  const applyResolution = async (next: 'hemat' | 'standar' | 'hd') => {
    const camera = tracksRef.current.find((track) => track.trackMediaType === 'video') || tracksRef.current[1];
    const configs = {
      hemat: { width: 640, height: 360, frameRate: 15, bitrateMax: 600, bitrateMin: 200 },
      standar: { width: 640, height: 480, frameRate: 24, bitrateMax: 1000, bitrateMin: 400 },
      hd: { width: 1280, height: 720, frameRate: 30, bitrateMax: 2000, bitrateMin: 800 },
    };
    try {
      if (camera?.setEncoderConfiguration) await camera.setEncoderConfiguration(configs[next]);
      setResolution(next);
      try { window.localStorage.setItem('amora.live.web.resolution', next); } catch { /* storage may be disabled */ }
      setStatus(`Resolusi kamera diubah ke ${next === 'hemat' ? 'Hemat 360p' : next === 'hd' ? 'HD 720p' : 'Standar 480p'}.`);
    } catch (e) {
      setStatus(`Gagal mengubah resolusi: ${errorMessage(e)}`);
    }
  };

  const changeCover = async () => {
    if (coverBusy) return;
    const asset = await pickImage([1, 1]);
    if (!asset) return;
    setCoverBusy(true);
    try { setUser(await api.post('/api/me/avatar', await imageForm(asset.uri, asset.mimeType))); }
    catch (e) { setStatus(errorMessage(e)); }
    finally { setCoverBusy(false); }
  };

  const activateCamera = async () => {
    if (busy || previewReady) return;
    setBusy(true);
    setStatus('Meminta izin kamera dan mikrofon…');
    try {
      const AgoraRTC = await loadAgoraWeb();
      const [mic, camera] = await AgoraRTC.createMicrophoneAndCameraTracks(
        { encoderConfig: 'music_standard' },
        { encoderConfig: '480p_1', optimizationMode: 'detail', facingMode: cameraFacing }
      );
      tracksRef.current = [mic, camera];
      cameraSourceTrackRef.current = camera;
      setCameraDevices(await AgoraRTC.getCameras().catch(() => []));
      setPreviewReady(true);
      setStatus('Kamera siap. Periksa tampilan sebelum mulai live.');
      setTimeout(attachPreview, 150);
    } catch (e) {
      await cleanupRtc();
      setStatus(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const toggleMute = () => {
    const next = !muted;
    const mic = tracksRef.current.find((track) => track.trackMediaType === 'audio') || tracksRef.current[0];
    try { mic?.setEnabled(!next); } catch { /* track may already be closed */ }
    setMuted(next);
  };

  const openBeauty = async () => {
    if (beautyStream && beautyInputVideo) {
      setBeautyOpen(true);
      return;
    }
    const camera = cameraSourceTrackRef.current
      || tracksRef.current.find((track) => track.trackMediaType === 'video')
      || tracksRef.current[1];
    const mediaTrack = camera?.getMediaStreamTrack?.();
    if (!mediaTrack || mediaTrack.readyState !== 'live') {
      setStatus('Aktifkan kamera Agora terlebih dahulu sebelum membuka Beauty.');
      return;
    }
    try {
      // Reuse Agora's live MediaStreamTrack as Jeeliz input. This video element
      // does not request camera permission and does not open another camera.
      const input = document.createElement('video');
      input.muted = true;
      input.autoplay = true;
      input.playsInline = true;
      input.srcObject = new MediaStream([mediaTrack]);
      await input.play();
      if (input.readyState < 2) {
        await new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(() => reject(new Error('Video kamera Agora belum siap untuk Beauty.')), 8000);
          input.addEventListener('loadeddata', () => { window.clearTimeout(timer); resolve(); }, { once: true });
        });
      }
      setBeautyInputVideo(input);
      setBeautyOpen(true);
      setStatus('Kamera Agora tersambung ke pemroses Jeeliz.');
    } catch (error) {
      setStatus(errorMessage(error));
    }
  };

  const flipCamera = async () => {
    if (busy) return;
    const next = cameraFacing === 'user' ? 'environment' : 'user';
    try {
      const AgoraRTC = await loadAgoraWeb();
      const devices = cameraDevices.length ? cameraDevices : await AgoraRTC.getCameras();
      const preferred = devices.find((d: any) => next === 'user' ? /front|facetime|user/i.test(d.label) : /back|rear|environment/i.test(d.label));
      const camera = tracksRef.current[1];
      if (camera && preferred?.deviceId) await camera.setDevice(preferred.deviceId);
      else {
        setStatus('Kamera tidak menyediakan pilihan depan/belakang pada browser ini.');
        return;
      }
      setCameraFacing(next);
      setStatus(next === 'user' ? 'Kamera depan aktif.' : 'Kamera belakang aktif.');
    } catch (e) { setStatus(errorMessage(e)); }
  };

  const loadMine = useCallback(async () => {
    try {
      const r = await api.get<{ current: { id: number; status: string } | null; provider: 'agora' | 'mediamtx' }>('/api/live/mine');
      setProvider(r.provider);
      if (r.current?.id) setStatus('Masih ada sesi live yang tercatat. Akhiri dari perangkat yang memulainya.');
    } catch (e) { setStatus(errorMessage(e)); }
  }, []);

  useEffect(() => { loadMine(); }, [loadMine]);
  useEffect(() => {
    if (!previewReady) return;
    const id = setTimeout(attachPreview, 100);
    return () => clearTimeout(id);
  }, [previewReady, attachPreview]);

  useEffect(() => {
    if (!liveId) return;
    liveIdRef.current = liveId;
    const heartbeat = setInterval(() => {
      const id = liveIdRef.current;
      if (id) api.post(`/api/live/${id}/heartbeat`).catch(() => {});
    }, 5000);
    const clock = setInterval(() => setElapsed(Math.floor((Date.now() - startedAtRef.current) / 1000)), 1000);
    return () => { clearInterval(heartbeat); clearInterval(clock); };
  }, [liveId]);

  useEffect(() => () => { void cleanupRtc(); }, [cleanupRtc]);

  const start = async () => {
    if (busy || liveId) return;
    if (!title.trim()) { setStatus('Silakan masukkan judul room live terlebih dahulu.'); return; }
    setBusy(true);
    setStatus('Menghubungkan ke Agora…');
    let createdLiveId: number | null = null;
    try {
      setStatus('DEBUG 1/5: Meminta sesi dan token live…');
      const r = await api.post<LiveIngest>('/api/live/start', { title: title.trim() });
      setStatus('DEBUG 2/5: API start berhasil, memeriksa token Agora…');
      createdLiveId = r.id;
      const info = r.agora as AgoraJoinInfo | null | undefined;
      if (r.provider !== 'agora' || !info) throw new Error('Provider live backend bukan Agora. PWA ini hanya disiapkan untuk provider Agora; backend tidak diubah.');
      if (!info.token) throw new Error('Token Agora tidak tersedia. Periksa konfigurasi App Certificate pada server.');
      const AgoraRTC = await loadAgoraWeb();
      const client = AgoraRTC.createClient({ mode: 'live', codec: 'vp8' });
      clientRef.current = client;
      setStatus('DEBUG 3/5: Mengatur role host dan bergabung ke channel Agora…');
      await client.setClientRole('host');
      await client.join(info.appId, info.channel, info.token, info.uid);
      setStatus('DEBUG 4/5: Agora JOIN berhasil, menyiapkan video dan audio…');
      const beautyMediaTrack = beautyStream?.getVideoTracks?.()[0];
      if (beautyMediaTrack && beautyMediaTrack.readyState === 'live') {
        const existingMic = tracksRef.current.find((track) => track.trackMediaType === 'audio') || tracksRef.current[0];
        const mic = existingMic || await AgoraRTC.createMicrophoneAudioTrack({ encoderConfig: 'music_standard' });
        const beautyVideo = AgoraRTC.createCustomVideoTrack({
          mediaStreamTrack: beautyMediaTrack,
          frameRate: resolution === 'hemat' ? 15 : resolution === 'hd' ? 30 : 24,
          // Match the portrait canvas published by Jeeliz to the selected
          // portrait resolution. The previous 640x480 values forced Agora
          // to treat the Beauty stream as landscape and letterbox/crop it.
          width: resolution === 'hemat' ? 360 : resolution === 'hd' ? 720 : 480,
          height: resolution === 'hemat' ? 640 : resolution === 'hd' ? 1280 : 848,
          optimizationMode: 'detail',
        });
        tracksRef.current = [mic, beautyVideo];
      } else if (tracksRef.current.length < 2) {
        const [mic, camera] = await AgoraRTC.createMicrophoneAndCameraTracks(
          { encoderConfig: 'music_standard' },
          { encoderConfig: resolution === 'hemat' ? '360p_1' : resolution === 'hd' ? '720p_1' : '480p_1', optimizationMode: 'detail', facingMode: cameraFacing }
        );
        tracksRef.current = [mic, camera];
        cameraSourceTrackRef.current = camera;
      }
      setStatus('DEBUG 5/5: Mengirim track audio/video ke Agora (PUBLISH)…');
      await client.publish(tracksRef.current);
      setPreviewReady(true);
      setTimeout(attachPreview, 100);
      setLiveId(r.id);
      liveIdRef.current = r.id;
      startedAtRef.current = Date.now();
      setElapsed(0);
      setStatus(beautyMediaTrack ? 'BERHASIL: API START OK · AGORA JOIN OK · PUBLISH OK · Beauty Jeeliz aktif.' : 'BERHASIL: API START OK · AGORA JOIN OK · PUBLISH OK · Kamera normal.');
    } catch (e) {
      await cleanupRtc();
      if (beautyStream) { setBeautyStream(null); setBeautyOpen(false); setBeautyInputVideo(null); }
      if (createdLiveId) await api.post(`/api/live/${createdLiveId}/end`).catch(() => {});
      setStatus(errorMessage(e));
    } finally { setBusy(false); }
  };

  const stop = async () => {
    if (!liveId || busy) return;
    setBusy(true);
    setStatus('Mengakhiri siaran…');
    const id = liveId;
    liveIdRef.current = null;
    await cleanupRtc();
    try {
      await api.post(`/api/live/${id}/end`);
      setLiveId(null);
      setElapsed(0);
      setSummaryId(id);
      setBeautyOpen(false);
      setBeautyStream(null);
      setBeautyInputVideo(null);
      setStatus('Siaran sudah diakhiri.');
    } catch (e) { setStatus('Video terputus, tetapi status server gagal diperbarui: ' + errorMessage(e)); }
    finally { setBusy(false); }
  };

  const fmt = (n: number) => [Math.floor(n / 3600), Math.floor((n % 3600) / 60), n % 60].map(x => String(x).padStart(2, '0')).join(':');

  if (summaryId) return <LiveSummary liveId={summaryId} onClose={() => setSummaryId(null)} />;

  return (
    <View style={s.page}>
      <View nativeID="amora-agora-web-preview" style={s.camera} />
      {!previewReady && !liveId ? <View style={s.cameraPlaceholder}>
        <Pressable onPress={activateCamera} disabled={busy} style={s.activateBtn}>
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.activateText}>Aktifkan Kamera</Text>}
        </Pressable>
      </View> : null}

      {!liveId ? <>
        <View style={[s.setupTop, { paddingTop: insets.top + 8 }, previewMode && { display: 'none' }]}>
          <Pressable onPress={() => { if (router.canGoBack()) router.back(); else router.replace("/"); }} style={[s.roundBtn, s.setupClose]} hitSlop={12}><Ionicons name="close" size={25} color="#fff" /></Pressable>
          <Pressable onPress={() => setPolicyOpen(true)} style={s.policy}><Text style={s.policyText}>Kebijakan Siaran Langsung</Text></Pressable>
          <View style={{ width: 40 }} />
        </View>
        <View style={[s.titleRow, previewMode && { display: 'none' }]}>
          {user?.avatarUrl ? <Image source={{ uri: user.avatarUrl }} style={s.avatar} /> : <View style={[s.avatar, s.avatarFallback]}><Text style={s.avatarLetter}>{(user?.displayName || 'A').slice(0,1).toUpperCase()}</Text></View>}
          <Pressable onPress={changeCover} disabled={coverBusy} style={s.coverEdit}>
            {coverBusy ? <ActivityIndicator color="#fff" size="small" /> : <Ionicons name="pencil" size={13} color="#fff" />}
          </Pressable>
          <TextInput value={title} onChangeText={setTitle} maxLength={60} multiline placeholder="Silakan masukkan judul untuk room live" placeholderTextColor="rgba(255,255,255,0.78)" style={s.titleInput}/>
        </View>
        {!previewMode && previewReady ? <Pressable onPress={() => setPreviewMode(true)} style={s.previewLink}>
          <Text style={s.previewText}>Pratinjau Live</Text><Ionicons name="arrow-forward" size={20} color="#fff" />
        </Pressable> : null}
        {!previewMode ? <View style={[s.setupBottom, { paddingBottom: insets.bottom + 18 }]}>
          <View style={s.tools}>
            <Pressable onPress={() => { void flipCamera(); }} disabled={!previewReady || busy} style={s.tool}>
              <Ionicons name="camera-reverse-outline" size={28} color="#fff" /><Text style={s.toolText}>Putar</Text>
            </Pressable>
            <Pressable onPress={() => setChallengeOpen(true)} style={s.tool}>
              <Ionicons name="gift-outline" size={28} color="#fff" /><Text style={s.toolText}>Hadiah</Text>
            </Pressable>
            <Pressable onPress={() => { void openBeauty(); }} style={s.tool}>
              <Ionicons name="sparkles" size={29} color="#F9A8D4" /><Text style={[s.toolText,{color:'#F9A8D4'}]}>Cantik</Text>
            </Pressable>
            <Pressable onPress={() => setResolutionOpen(true)} style={s.tool}>
              <Ionicons name="contrast-outline" size={28} color="#fff" /><Text style={s.toolText}>Resolusi</Text>
            </Pressable>
          </View>
          <Pressable onPress={start} disabled={busy || (!previewReady && !beautyStream)} style={[s.go, (busy || (!previewReady && !beautyStream)) && s.disabled]}>
            <LinearGradient colors={['#FF5FC4','#FF2D7E']} start={{x:0,y:0}} end={{x:1,y:0}} style={s.goBg}>
              {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.goText}>Mulai Live</Text>}
            </LinearGradient>
          </Pressable>
          {provider && provider !== 'agora' ? <Text style={s.warning}>Backend saat ini melaporkan provider {provider}. PWA membutuhkan provider Agora.</Text> : null}
        </View> : <View style={[s.previewScreen,{paddingTop:insets.top+10,paddingBottom:insets.bottom+14}]}>
          <View style={s.previewHeader}>
            <View style={s.hostPill}>
              {user?.avatarUrl ? <Image source={{uri:user.avatarUrl}} style={s.hostAvatar}/> : null}
              <View><Text style={s.liveName}>{user?.displayName || 'Host Amora'}</Text><Text style={s.hostSub}>{title.trim() || 'Live'}</Text></View>
            </View>
            <View style={{flex:1}}/>
            <Pressable onPress={start} disabled={busy || !previewReady} style={s.previewStart}><Text style={s.previewStartText}>Mulai Live</Text></Pressable>
            <Pressable onPress={()=>setPreviewMode(false)} style={s.roundBtn}><Ionicons name="close" size={24} color="#fff"/></Pressable>
          </View>
          <View style={{flex:1}}/>
          <View style={s.previewNotice}><Text style={s.previewNoticeText}>Pemberitahuan  Selamat datang di room live saya! Platform ini mendorong lingkungan streaming yang positif dan sehat. Silakan berkomunikasi dengan sopan.</Text></View>
          <View style={s.previewComposer}><Text style={s.previewPlaceholder}>Katakan sesuatu…</Text><Ionicons name="happy-outline" size={23} color="#fff"/><Ionicons name="gift-outline" size={25} color="#fff"/><Ionicons name="ellipsis-horizontal" size={24} color="#fff"/></View>
        </View>}
        <ChallengeEditor visible={challengeOpen} onClose={() => setChallengeOpen(false)} />
      </> : null}

      {liveId ? <>
        <View style={[s.liveTop, { paddingTop: insets.top + 8 }]}>
          <View style={s.hostPill}>
            {user?.avatarUrl ? <Image source={{ uri: user.avatarUrl }} style={s.hostAvatar} /> : <View style={[s.hostAvatar, s.avatarFallback]}><Text style={s.avatarLetter}>{(user?.displayName || 'A').slice(0,1).toUpperCase()}</Text></View>}
            <View style={{ maxWidth: 140 }}>
              <Text style={s.liveName} numberOfLines={1}>{user?.displayName || 'Host Amora'}</Text>
              <Text style={s.hostSub} numberOfLines={1}>{title.trim() || 'Live'}</Text>
            </View>
          </View>
          <View style={{ flex: 1 }} />
          <LiveViewers liveId={liveId} count={room.viewers} list={room.viewerList} unit={room.viewerUnit} />
          <Pressable onPress={() => setEndConfirmOpen(true)} style={s.liveClose}><Text style={s.close}>×</Text></Pressable>
        </View>
        <LiveStatsRow stats={room.stats} top={insets.top + 64} left={14} />
        <View style={[s.timerRow, { top: insets.top + 82 }]} pointerEvents="none">
          <View style={s.timerPill}><Text style={s.timerText}>◷ {fmt(elapsed)}</Text></View>
        </View>
        {room.detail?.challenges?.length ? <LiveChallengeList items={room.detail.challenges} top={insets.top + 110} left={14} /> : null}
        <LiveNotePill note={room.detail?.note} top={insets.top + 140} />
        <Pressable onPress={() => setBeautyOpen(true)} style={[s.beautyFab, { top: insets.top + 96 }]}><Text style={s.beautyIcon}>✦</Text></Pressable>
        <LuckyTicker liveId={liveId} bottom={insets.bottom + 290} />
        <LiveChatPanel liveId={liveId} chat={room.chat} bottomInset={insets.bottom + 8}
          onMore={() => setRoomMenuOpen(true)} onGift={() => setGiftListOpen(true)} onGame={() => setGameListOpen(true)} webCompact
          footer={<LuckySummaryHost liveId={liveId} />} />
        <LiveJoinBanner events={room.joinQueue} onDone={room.doneJoin} bottom={insets.bottom + 300} />
        <GiftSheet visible={giftListOpen} onClose={() => setGiftListOpen(false)} asHost viewOnly />
        {gameListOpen ? <GameList onClose={() => setGameListOpen(false)} /> : null}
        <LiveHostMenu
          shareUrl={user ? `${getSiteUrl()}/share/live?id=${user.id}` : undefined}
          shareText={user ? `Nonton live ${user.displayName} di Amora 🔴 ${getSiteUrl()}/share/live?id=${user.id}` : undefined}
          visible={roomMenuOpen}
          onClose={() => setRoomMenuOpen(false)}
          bottomInset={insets.bottom}
          muted={muted}
          onToggleMute={toggleMute}
          onFlip={() => { void flipCamera(); }}
          agoraTools={false}
          beauty={NO_BEAUTY}
          beautyOk={false}
          onBeauty={() => {}}
          res={'standar' as ResolutionKey}
          onRes={() => {}}
          title={title}
          onSaveTitle={async (nextTitle) => {
            await api.patch(`/api/live/${liveId}`, { title: nextTitle });
            setTitle(nextTitle);
          }}
          note={room.detail?.note?.text ?? null}
          onSetNote={async (nextNote) => {
            if (!liveId) return;
            await api.put(`/api/live/${liveId}/note`, { text: nextNote });
            room.reload();
          }}
          ticket={null}
          onSetTicket={async (giftId) => {
            if (!liveId) return;
            await api.put(`/api/live/${liveId}/ticket`, { giftId });
            room.reload();
          }}
        />
      </> : null}

      {endConfirmOpen ? <View style={s.modalBack}>
        <View style={s.modalCard}>
          <Text style={s.modalTitle}>Akhiri live?</Text>
          <Text style={s.modalText}>Penonton akan keluar dari siaranmu.</Text>
          <Pressable onPress={() => setEndConfirmOpen(false)} style={s.startBtn}><Text style={s.startText}>Lanjut Live</Text></Pressable>
          <Pressable onPress={() => { setEndConfirmOpen(false); void stop(); }} disabled={busy} style={s.stopBtn}><Text style={s.startText}>Akhiri Siaran</Text></Pressable>
        </View>
      </View> : null}

      {beautyOpen || !!beautyStream ? <View pointerEvents={beautyOpen ? 'auto' : 'none'} style={[s.beautyScreen, !beautyOpen && { opacity: 0 }]}>
        <Pressable onPress={() => setBeautyOpen(false)} style={[s.roundBtn, { position: 'absolute', top: insets.top + 8, left: 18, zIndex: 30 }]}><Ionicons name="close" size={25} color="#fff" /></Pressable>
        {!liveId || beautyStream ? <View style={s.beautyCamera}>{beautyInputVideo ? <JeelizBeautyPreview inputVideo={beautyInputVideo} onReady={handleBeautyReady} effect={beautyEffect} beautyEnabled={beautyEnabled} makeupSettings={makeupSettings} /> : <Text style={s.modalText}>Menyiapkan kamera Agora…</Text>}</View> : <Text style={s.modalText}>Beauty tidak dapat diaktifkan di tengah siaran pada tahap uji ini. Akhiri live lalu buka Beauty sebelum mulai siaran.</Text>}
        <View style={[s.beautyPanel, { paddingBottom: Math.max(insets.bottom, 12) + 12 }]}>
          <View style={s.beautyPanelHeader}>
            <Pressable onPress={() => setBeautyOpen(false)} style={s.beautyBack}><Ionicons name="chevron-back" size={22} color="#fff" /><Text style={s.beautyHeading}>Kecantikan</Text></Pressable>
            <Pressable onPress={() => setBeautyEnabled(v => !v)} style={[s.beautyToggle, beautyEnabled && s.beautyToggleOn]}><View style={[s.beautyToggleDot, beautyEnabled && s.beautyToggleDotOn]} /></Pressable>
          </View>
          <Text style={s.beautyLabel}>Efek kecantikan</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.beautyCategories}>
            {([{key:'skin',label:'Perawatan Kulit'},{key:'face',label:'Bentuk Wajah'},{key:'makeup',label:'Makeup'}] as const).map(item =>
              <Pressable key={item.key} onPress={() => setBeautyCategory(item.key)} style={[s.beautyCategory, beautyCategory===item.key && s.beautyCategoryActive]}><Text style={[s.beautyCategoryText, beautyCategory===item.key && s.beautyCategoryTextActive]}>{item.label}</Text></Pressable>
            )}
          </ScrollView>
          {beautyCategory === 'makeup' ? <>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.beautyCategories}>
              {makeupKinds.map(kind => <Pressable key={kind} onPress={() => setMakeupKind(kind)} style={[s.beautyCategory, makeupKind===kind && s.beautyCategoryActive]}><Text style={[s.beautyCategoryText, makeupKind===kind && s.beautyCategoryTextActive]}>{makeupLabels[kind]}</Text></Pressable>)}
            </ScrollView>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.beautyEffects}>
              <Pressable onPress={() => setMakeupValue(makeupKind,null)} style={s.beautyEffectItem}><View style={[s.beautyEffectIcon,!makeupSettings[makeupKind] && s.beautyEffectIconActive]}><Text style={s.beautyEffectGlyph}>⊗</Text></View><Text style={s.beautyEffectText}>Mati</Text></Pressable>
              {makeupPalettes[makeupKind].map(item => <Pressable key={item.label} onPress={() => setMakeupValue(makeupKind,{color:item.color})} style={s.beautyEffectItem}><View style={[s.beautyEffectIcon, makeupSettings[makeupKind]?.color===item.color && s.beautyEffectIconActive]}><View style={{width:28,height:28,borderRadius:14,backgroundColor:item.color}} /></View><Text style={[s.beautyEffectText, makeupSettings[makeupKind]?.color===item.color && s.beautyEffectTextActive]}>{item.label}</Text></Pressable>)}
            </ScrollView>
            {makeupSettings[makeupKind] ? <View style={{flexDirection:'row',alignItems:'center',gap:12,paddingHorizontal:8}}><Text style={s.beautyEffectText}>Intensitas</Text><View style={{flex:1}}>{createElement('input' as any,{type:'range',min:0,max:100,value:Math.round((makeupSettings[makeupKind]?.intensity ?? 0.55)*100),onChange:(e:any)=>setMakeupValue(makeupKind,{intensity:Number(e.target.value)/100}),style:{width:'100%',accentColor:'#9B5CFF'}})}</View><Text style={s.beautyEffectText}>{Math.round((makeupSettings[makeupKind]?.intensity ?? 0.55)*100)}%</Text></View> : <Text style={s.beautyEffectText}>Pilih warna/gaya {makeupLabels[makeupKind].toLowerCase()} di atas.</Text>}
            <Pressable onPress={() => setMakeupSettings({})} style={s.beautyCategory}><Text style={s.beautyCategoryText}>Reset semua makeup</Text></Pressable>
          </> : <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.beautyEffects}>
            {([{key:'original',label:'Asli',glyph:'⊗'},{key:'natural',label:'Natural',glyph:'✿'},{key:'bright',label:'Cerah',glyph:'✿'},{key:'tokyo',label:'Tokyo',glyph:'✿'}] as const).map(item =>
              <Pressable key={item.key} onPress={() => setBeautyEffect(item.key)} style={s.beautyEffectItem}><View style={[s.beautyEffectIcon, beautyEffect===item.key && s.beautyEffectIconActive]}><Text style={s.beautyEffectGlyph}>{item.glyph}</Text></View><Text style={[s.beautyEffectText, beautyEffect===item.key && s.beautyEffectTextActive]}>{item.label}</Text></Pressable>
            )}
          </ScrollView>}
          <Pressable onPress={() => { setBeautyOpen(false); setStatus(beautyStream ? 'Beauty siap dipakai untuk siaran.' : 'Kamera Beauty siap.'); }} disabled={!beautyStream} style={[s.beautyUse, !beautyStream && { opacity: 0.5 }]}><Text style={s.startText}>Gunakan Beauty</Text></Pressable>
        </View>
      </View> : null}

      {resolutionOpen ? <View style={s.modalBack}>
        <View style={s.modalCard}>
          <Text style={s.modalTitle}>Resolusi</Text>
          <Text style={s.modalText}>Pilih kualitas video kamera untuk siaran. Pengaturan diterapkan langsung ke kamera Web.</Text>
          {([
            { key: 'hemat', label: 'Hemat · 360p', note: 'Lebih hemat kuota dan cocok untuk jaringan lemah.' },
            { key: 'standar', label: 'Standar · 480p', note: 'Kualitas seimbang untuk penggunaan sehari-hari.' },
            { key: 'hd', label: 'HD · 720p', note: 'Gambar lebih tajam, membutuhkan jaringan lebih stabil.' },
          ] as const).map((item) => <Pressable key={item.key} onPress={() => { void applyResolution(item.key); setResolutionOpen(false); }} style={[s.resOption, resolution === item.key && s.resOptionActive]}>
            <View style={{ flex: 1, gap: 4 }}><Text style={s.resLabel}>{item.label}</Text><Text style={s.resNote}>{item.note}</Text></View>
            {resolution === item.key ? <Ionicons name="checkmark-circle" size={22} color="#A78BFA" /> : null}
          </Pressable>)}
          <Pressable onPress={()=>setResolutionOpen(false)} style={s.startBtn}><Text style={s.startText}>Tutup</Text></Pressable>
        </View>
      </View> : null}

      {policyOpen ? <View style={s.modalBack}>
        <View style={s.modalCard}>
          <Text style={s.modalTitle}>Kebijakan Siaran Langsung</Text>
          <Text style={s.modalText}>• Dilarang menayangkan konten telanjang, pornografi, kekerasan, atau yang melanggar hukum.</Text>
          <Text style={s.modalText}>• Dilarang membagikan nomor HP, tautan, atau akun sosial media.</Text>
          <Text style={s.modalText}>• Admin dapat menghentikan siaran yang melanggar aturan.</Text>
          <Text style={s.modalText}>• Hanya host yang sudah menyelesaikan verifikasi wajah yang dapat live.</Text>
          <Pressable onPress={() => setPolicyOpen(false)} style={s.startBtn}><Text style={s.startText}>Mengerti</Text></Pressable>
        </View>
      </View> : null}
    </View>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, minHeight: '100%', backgroundColor: '#08060d', overflow: 'hidden' },
  camera: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: '#17101f' },
  cameraPlaceholder: { position: 'absolute', top: '48%', left: 20, right: 20, alignItems: 'center', zIndex: 2 },
  activateBtn: { backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 24, paddingHorizontal: 24, paddingVertical: 12 },
  activateText: { color: '#fff', fontWeight: '800' },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingTop: 12 },
  setupTop: { flexDirection:'row', alignItems:'center', justifyContent:'space-between', paddingHorizontal:28, zIndex:4 },
  roundBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)', borderRadius: 20 },
  close: { color: '#fff', fontSize: 30, lineHeight: 34 },
  policy: { backgroundColor: '#8B5CF6', borderRadius: 18, paddingHorizontal: 15, height: 32, alignItems: 'center', justifyContent: 'center' },
  policyText: { color: '#fff', fontSize: 12, fontWeight: '600' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 26, marginHorizontal: 32, padding: 8, borderRadius: 16, zIndex: 8 },
  setupClose: { zIndex: 20, elevation: 20 },
  coverEdit:{position:'absolute',left:94,top:40,width:30,height:30,borderRadius:15,backgroundColor:'#8B5CF6',borderWidth:2,borderColor:'#fff',alignItems:'center',justifyContent:'center',zIndex:10,elevation:10},
  previewLink:{position:'absolute',right:28,bottom:'43%',flexDirection:'row',alignItems:'center',gap:12,zIndex:5,elevation:5},
  previewText:{color:'#fff',fontSize:16},
  setupBottom:{position:'absolute',left:0,right:0,bottom:0,paddingHorizontal:22,gap:30,zIndex:4},
  go:{height:58,borderRadius:32,overflow:'hidden'},
  goBg:{flex:1,alignItems:'center',justifyContent:'center'},
  goText:{color:'#fff',fontSize:19,fontWeight:'700'},
  previewScreen:{...StyleSheet.absoluteFillObject,paddingHorizontal:20,zIndex:6},
  previewHeader:{flexDirection:'row',alignItems:'center',gap:10},
  previewStart:{backgroundColor:'#FF3D9A',borderRadius:22,paddingHorizontal:16,paddingVertical:10},
  previewStartText:{color:'#fff',fontWeight:'700'},
  previewNotice:{backgroundColor:'rgba(0,80,38,0.78)',borderRadius:18,padding:14,marginBottom:14},
  previewNoticeText:{color:'#fff',fontSize:14,lineHeight:21},
  previewComposer:{flexDirection:'row',alignItems:'center',gap:22,backgroundColor:'rgba(0,0,0,0.55)',borderRadius:28,padding:15},
  previewPlaceholder:{color:'rgba(255,255,255,0.75)',flex:1,fontSize:15},
  avatar: { width: 64, height: 64, borderRadius: 14 },
  avatarFallback: { backgroundColor: '#7C3AED', alignItems: 'center', justifyContent: 'center' },
  avatarLetter: { color: '#fff', fontSize: 25, fontWeight: '800' },
  titleInput: { flex: 1, minHeight: 50, color: '#fff', fontSize: 14, textAlignVertical: 'center' },
  liveTop: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12 },
  hostPill: { flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: 'rgba(0,0,0,0.4)', borderRadius: 22, padding: 3, paddingRight: 11 },
  hostAvatar: { width: 34, height: 34, borderRadius: 17 },
  hostSub: { color: 'rgba(255,255,255,0.8)', fontSize: 10 },
  liveName: { color: '#fff', fontWeight: '700', fontSize: 12 },
  liveClose: { width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' },
  timerRow: { position: 'absolute', left: 14, right: 14 },
  timerPill: { alignSelf: 'flex-start', backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 14, paddingHorizontal: 10, paddingVertical: 6 },
  timerText: { color: '#fff', fontSize: 12 },
  beautyFab: { position: 'absolute', right: 14, width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', zIndex: 30 },
  beautyIcon: { color: '#F9A8D4', fontSize: 22 },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 22, paddingBottom: 28, gap: 20 },
  status: { color: 'rgba(255,255,255,0.82)', fontSize: 12, textAlign: 'center', textShadowColor: '#000', textShadowRadius: 4 },
  tools: { flexDirection: 'row', justifyContent: 'space-around', gap: 12 },
  tool: { alignItems: 'center', gap: 8, minWidth: 58 },
  toolIcon: { color: '#fff', fontSize: 28 },
  toolText: { color: '#fff', fontSize: 14, textShadowColor: '#000', textShadowRadius: 4 },
  startBtn: { height: 48, borderRadius: 28, backgroundColor: '#FF3D9A', alignItems: 'center', justifyContent: 'center' },
  startText: { color: '#fff', fontSize: 15, fontWeight: '800' },
  stopBtn: { height: 48, borderRadius: 28, backgroundColor: '#dc3545', alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.55 },
  warning: { color: '#ffd18a', fontSize: 12, textAlign: 'center' },
  beautyScreen:{...StyleSheet.absoluteFillObject,zIndex:1000,elevation:1000,backgroundColor:'transparent',justifyContent:'flex-end'},
  // Keep the Agora/Jeeliz preview edge-to-edge behind the Beauty controls.
  // The Beauty panel is an overlay; it must not reduce the camera viewport.
  beautyCamera:{...StyleSheet.absoluteFillObject,justifyContent:'flex-start',paddingBottom:0,backgroundColor:'#08060d',zIndex:0},
  // Overlay the controls on the bottom of the full-screen camera instead of
  // taking layout height away from the camera preview.
  beautyPanel:{position:'absolute',left:0,right:0,bottom:0,backgroundColor:'#211333',borderTopLeftRadius:30,borderTopRightRadius:30,paddingTop:14,paddingHorizontal:16,gap:10,minHeight:260,zIndex:20,elevation:20},
  beautyPanelHeader:{flexDirection:'row',alignItems:'center',justifyContent:'space-between'},
  beautyBack:{flexDirection:'row',alignItems:'center',gap:5},
  beautyHeading:{color:'#fff',fontSize:16,fontWeight:'800'},
  beautyToggle:{width:48,height:28,borderRadius:18,backgroundColor:'#51465f',padding:3,justifyContent:'center'},
  beautyToggleOn:{backgroundColor:'#8B5CF6'},
  beautyToggleDot:{width:22,height:22,borderRadius:11,backgroundColor:'#fff'},
  beautyToggleDotOn:{alignSelf:'flex-end'},
  beautyLabel:{color:'#fff',fontSize:12,fontWeight:'700'},
  beautyCategories:{gap:10,paddingVertical:2},
  beautyCategory:{paddingHorizontal:14,paddingVertical:9,borderRadius:24,backgroundColor:'#393047'},
  beautyCategoryActive:{backgroundColor:'#574078'},
  beautyCategoryText:{color:'#c9b9e5',fontSize:14,fontWeight:'700'},
  beautyCategoryTextActive:{color:'#e5d5ff'},
  beautyEffects:{gap:24,paddingHorizontal:8,paddingTop:2,paddingBottom:8},
  beautyEffectItem:{width:66,alignItems:'center',gap:6},
  beautyEffectIcon:{width:50,height:50,borderRadius:25,backgroundColor:'#393047',alignItems:'center',justifyContent:'center'},
  beautyEffectIconActive:{backgroundColor:'#6039a0'},
  beautyEffectGlyph:{color:'#fff',fontSize:28},
  beautyEffectText:{color:'#fff',fontSize:13},
  beautyEffectTextActive:{color:'#e6d5ff',fontWeight:'800'},
  beautyUse:{height:40,borderRadius:22,backgroundColor:'#a32972',alignItems:'center',justifyContent:'center'},
  modalBack: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(0,0,0,0.78)', justifyContent: 'center', alignItems: 'center', padding: 22, zIndex: 1000, elevation: 1000 },
  modalCard: { width: '100%', maxWidth: 440, maxHeight: '88%', backgroundColor: '#21182e', borderRadius: 20, padding: 20, gap: 13, zIndex: 1001, elevation: 1001 },
  modalTitle: { color: '#fff', fontSize: 18, fontWeight: '800' },
  modalText: { color: '#e4d6ef', fontSize: 13, lineHeight: 19 },
  resOption:{flexDirection:'row',alignItems:'center',gap:12,padding:13,borderRadius:14,backgroundColor:'rgba(255,255,255,0.06)',borderWidth:1,borderColor:'rgba(255,255,255,0.08)'},
  resOptionActive:{borderColor:'#A78BFA',backgroundColor:'rgba(139,92,246,0.16)'},
  resLabel:{color:'#fff',fontSize:15,fontWeight:'700'},
  resNote:{color:'#c9bdd8',fontSize:12,lineHeight:17},
});
