import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { api, errorMessage } from '@/lib/api';
import type { AgoraJoinInfo, LiveIngest } from '@/lib/types';

declare global {
  interface Window {
    AgoraRTC?: any;
  }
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
  const [title, setTitle] = useState('Live Amora');
  const [busy, setBusy] = useState(false);
  const [liveId, setLiveId] = useState<number | null>(null);
  const [status, setStatus] = useState('Siap memulai live dari iPhone.');
  const [provider, setProvider] = useState<'agora' | 'mediamtx' | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const clientRef = useRef<any>(null);
  const tracksRef = useRef<any[]>([]);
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
    if (client) {
      try { await client.leave(); } catch { /* already left */ }
    }
  }, []);

  const loadMine = useCallback(async () => {
    try {
      const r = await api.get<{ current: { id: number; status: string } | null; provider: 'agora' | 'mediamtx' }>('/api/live/mine');
      setProvider(r.provider);
      if (r.current?.id) setStatus('Masih ada sesi live yang tercatat. Akhiri dari perangkat yang memulainya.');
    } catch (e) {
      setStatus(errorMessage(e));
    }
  }, []);

  useEffect(() => { loadMine(); }, [loadMine]);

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
    setBusy(true);
    setStatus('Meminta akses kamera dan mikrofon…');
    try {
      const r = await api.post<LiveIngest>('/api/live/start', { title: title.trim() || 'Live Amora' });
      const info = r.agora as AgoraJoinInfo | null | undefined;
      if (r.provider !== 'agora' || !info) {
        await api.post(`/api/live/${r.id}/end`).catch(() => {});
        throw new Error('Provider live backend bukan Agora. PWA ini hanya disiapkan untuk provider Agora; backend tidak diubah.');
      }
      if (!info.token) {
        await api.post(`/api/live/${r.id}/end`).catch(() => {});
        throw new Error('Token Agora tidak tersedia. Periksa konfigurasi App Certificate pada server melalui pengelola backend.');
      }

      const AgoraRTC = await loadAgoraWeb();
      const client = AgoraRTC.createClient({ mode: 'live', codec: 'vp8' });
      clientRef.current = client;
      await client.setClientRole('host');
      await client.join(info.appId, info.channel, info.token, info.uid);
      const [microphone, camera] = await AgoraRTC.createMicrophoneAndCameraTracks(
        { encoderConfig: 'music_standard' },
        { encoderConfig: '480p_1', optimizationMode: 'detail' }
      );
      tracksRef.current = [microphone, camera];
      await client.publish([microphone, camera]);
      const preview = document.getElementById('amora-agora-web-preview');
      if (preview) camera.play(preview);
      setLiveId(r.id);
      liveIdRef.current = r.id;
      startedAtRef.current = Date.now();
      setElapsed(0);
      setStatus('LIVE — kamera iPhone tersambung ke Agora.');
    } catch (e) {
      await cleanupRtc();
      setStatus(errorMessage(e));
    } finally {
      setBusy(false);
    }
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
      setStatus('Siaran sudah diakhiri.');
    } catch (e) {
      setStatus('Video terputus, tetapi status server gagal diperbarui: ' + errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const fmt = (n: number) => [Math.floor(n / 3600), Math.floor((n % 3600) / 60), n % 60].map(x => String(x).padStart(2, '0')).join(':');

  return (
    <View style={s.page}>
      <View style={s.header}>
        <Text style={s.brand}>AMORA LIVE</Text>
        <Text style={s.sub}>Host iPhone • Agora Web SDK</Text>
      </View>
      <View style={s.preview}>
        <View nativeID="amora-agora-web-preview" style={s.video} />
        {!liveId && <View style={s.overlay}><Text style={s.overlayText}>Pratinjau kamera akan tampil di sini</Text></View>}
        {liveId ? <View style={s.liveBadge}><View style={s.dot}/><Text style={s.liveText}>LIVE {fmt(elapsed)}</Text></View> : null}
      </View>
      <View style={s.panel}>
        <Text style={s.label}>Judul siaran</Text>
        <TextInput
          value={title}
          onChangeText={setTitle}
          maxLength={80}
          placeholder="Tulis judul live"
          placeholderTextColor="#9b8eaa"
          editable={!liveId && !busy}
          style={s.titleInput}
        />
        <Pressable disabled={busy || !!liveId} onPress={start} style={[s.button, (busy || !!liveId) && s.disabled]}>
          {busy && !liveId ? <ActivityIndicator color="#fff" /> : <Text style={s.buttonText}>MULAI LIVE</Text>}
        </Pressable>
        {liveId ? <Pressable disabled={busy} onPress={stop} style={[s.stopButton, busy && s.disabled]}><Text style={s.buttonText}>AKHIRI LIVE</Text></Pressable> : null}
        <Text style={s.status}>{status}</Text>
        <Text style={s.note}>Gunakan Safari iPhone dan izinkan akses kamera serta mikrofon. Layar ini adalah jalur Web terpisah; APK Android tetap memakai Agora Native.</Text>
        {provider && provider !== 'agora' ? <Text style={s.warning}>Backend saat ini melaporkan provider {provider}. Tidak ada konfigurasi backend yang diubah.</Text> : null}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, minHeight: '100%', backgroundColor: '#100b18', padding: 16, alignItems: 'center' },
  header: { width: '100%', maxWidth: 560, paddingTop: 12, paddingBottom: 16 },
  brand: { color: '#e7c5ff', fontSize: 22, fontWeight: '900', letterSpacing: 2 },
  sub: { color: '#b8a8c8', fontSize: 13, marginTop: 4 },
  preview: { width: '100%', maxWidth: 560, aspectRatio: 9 / 14, maxHeight: 520, backgroundColor: '#21182e', borderRadius: 20, overflow: 'hidden', position: 'relative' },
  video: { width: '100%', height: '100%', transform: [{ scaleX: -1 }] },
  overlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', padding: 20 },
  overlayText: { color: '#c8bad4', textAlign: 'center' },
  liveBadge: { position: 'absolute', top: 14, left: 14, flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: '#b91c1c', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 30 },
  dot: { width: 7, height: 7, borderRadius: 8, backgroundColor: '#fff' },
  liveText: { color: '#fff', fontWeight: '800', fontSize: 12 },
  panel: { width: '100%', maxWidth: 560, backgroundColor: '#191222', borderRadius: 18, padding: 16, marginTop: 16 },
  label: { color: '#e8dff0', fontWeight: '700' },
  titleInput: { width: '100%', borderRadius: 12, borderWidth: 1, borderColor: '#4b3a68', backgroundColor: '#21182e', color: '#fff', fontSize: 16, padding: 13, marginTop: 7, marginBottom: 14 },
  button: { minHeight: 50, borderRadius: 13, backgroundColor: '#8739bd', alignItems: 'center', justifyContent: 'center' },
  stopButton: { minHeight: 50, borderRadius: 13, backgroundColor: '#b52c45', alignItems: 'center', justifyContent: 'center', marginTop: 10 },
  disabled: { opacity: 0.55 },
  buttonText: { color: '#fff', fontWeight: '900', letterSpacing: 1 },
  status: { color: '#e4d6ef', marginTop: 14, lineHeight: 20 },
  note: { color: '#a99bb7', fontSize: 12, lineHeight: 18, marginTop: 12 },
  warning: { color: '#ffcc80', fontSize: 12, lineHeight: 18, marginTop: 10 },
});
