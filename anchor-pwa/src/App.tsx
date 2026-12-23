import { useCallback, useEffect, useRef, useState } from 'react';
import AgoraRTC, { type IAgoraRTCClient, type ICameraVideoTrack, type IMicrophoneAudioTrack } from 'agora-rtc-sdk-ng';
import { Camera, CameraOff, CircleStop, LogOut, Mic, MicOff, Radio, ShieldCheck, Sparkles, Video } from 'lucide-react';
import { api, login, restoreSession, saveSession } from './api';

type HostProfile = { id: number; displayName?: string; username?: string; role: string; avatarUrl?: string };
type LiveMine = { current: { id: number; status: string } | null; provider?: 'agora' | 'mediamtx'; agoraAppId?: string | null };
type LiveIngest = { id: number; provider: 'agora' | 'mediamtx'; agora?: { appId: string; channel: string; uid: number; token: string | null } };

export default function App() {
  const [signedIn, setSignedIn] = useState(restoreSession());
  const [profile, setProfile] = useState<HostProfile | null>(null);
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [liveId, setLiveId] = useState<number | null>(null);
  const [isLive, setIsLive] = useState(false);
  const [muted, setMuted] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<'user' | 'environment'>('user');
  const [provider, setProvider] = useState<'agora' | 'mediamtx' | undefined>();
  const [status, setStatus] = useState('Siap untuk memulai siaran');
  const videoElement = useRef<HTMLDivElement>(null);
  const clientRef = useRef<IAgoraRTCClient | null>(null);
  const audioRef = useRef<IMicrophoneAudioTrack | null>(null);
  const videoRef = useRef<ICameraVideoTrack | null>(null);
  const liveIdRef = useRef<number | null>(null);

  const stopTracks = useCallback(async () => {
    const client = clientRef.current;
    try {
      if (client) {
        if (audioRef.current) await client.unpublish(audioRef.current);
        if (videoRef.current) await client.unpublish(videoRef.current);
        await client.leave();
      }
    } catch { /* koneksi mungkin sudah terputus */ }
    audioRef.current?.close();
    videoRef.current?.close();
    audioRef.current = null;
    videoRef.current = null;
    clientRef.current = null;
  }, []);

  const loadProfile = useCallback(async () => {
    const me = await api.get<HostProfile>('/api/me');
    if (me.role !== 'host') throw new Error('Hanya akun Host yang dapat menggunakan Host Studio.');
    setProfile(me);
    const mine = await api.get<LiveMine>('/api/live/mine');
    setProvider(mine.provider);
  }, []);

  useEffect(() => {
    if (!signedIn) return;
    loadProfile().catch((e: unknown) => {
      setError(e instanceof Error ? e.message : 'Gagal memuat profil');
      saveSession(null);
      setSignedIn(false);
    });
  }, [signedIn, loadProfile]);

  useEffect(() => {
    if (!isLive || liveId == null) return;
    const timer = window.setInterval(() => {
      api.post(`/api/live/${liveId}/heartbeat`).catch(() => setStatus('Koneksi terganggu — mencoba menyambung kembali'));
    }, 20000);
    return () => window.clearInterval(timer);
  }, [isLive, liveId]);

  useEffect(() => () => { void stopTracks(); }, [stopTracks]);

  async function handleLogin(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      await login(loginId, password);
      setPassword('');
      setSignedIn(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Login gagal');
    } finally { setBusy(false); }
  }

  async function startLive(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setError('');
    let createdId: number | null = null;
    try {
      const mine = await api.get<LiveMine>('/api/live/mine');
      setProvider(mine.provider);
      if (mine.provider !== 'agora') throw new Error('Server Live saat ini menggunakan MediaMTX. Host Studio PWA membutuhkan provider Agora Web.');
      if (!mine.agoraAppId) throw new Error('Agora App ID belum tersedia pada server.');
      setStatus('Meminta izin kamera dan mikrofon…');
      const [audio, video] = await AgoraRTC.createMicrophoneAndCameraTracks(
        { encoderConfig: 'speech_standard' },
        { encoderConfig: '480p_1', facingMode: cameraFacing },
      );
      audioRef.current = audio; videoRef.current = video;
      const ingest = await api.post<LiveIngest>('/api/live/start', { title: title.trim() });
      createdId = ingest.id;
      if (ingest.provider !== 'agora' || !ingest.agora) throw new Error('Data koneksi Agora dari server tidak lengkap.');
      const client = AgoraRTC.createClient({ mode: 'live', codec: 'vp8' });
      clientRef.current = client;
      await client.setClientRole('host');
      setStatus('Menghubungkan ke Agora…');
      await client.join(ingest.agora.appId, ingest.agora.channel, ingest.agora.token || null, ingest.agora.uid);
      await client.publish([audio, video]);
      if (videoElement.current) video.play(videoElement.current);
      setLiveId(ingest.id); liveIdRef.current = ingest.id;
      setIsLive(true); setStatus('Kamu sedang Live');
    } catch (e) {
      await stopTracks();
      if (createdId != null) await api.post(`/api/live/${createdId}/end`).catch(() => undefined);
      setError(e instanceof Error ? e.message : 'Tidak bisa memulai Live');
      setStatus('Siaran belum dimulai');
    } finally { setBusy(false); }
  }

  async function endLive() {
    setBusy(true); setError('');
    const id = liveIdRef.current;
    await stopTracks();
    if (id != null) {
      try { await api.post(`/api/live/${id}/end`); }
      catch (e) { setError(e instanceof Error ? e.message : 'Gagal mengakhiri Live di server'); }
    }
    liveIdRef.current = null; setLiveId(null); setIsLive(false);
    setStatus('Siaran telah berakhir');
    setBusy(false);
  }

  async function switchCamera() {
    const track = videoRef.current;
    if (!track) return;
    try {
      const cameras = await AgoraRTC.getCameras();
      if (cameras.length < 2) { setError('Kamera depan/belakang tidak tersedia.'); return; }
      const nextFacing = cameraFacing === 'user' ? 'environment' : 'user';
      const activeDeviceId = track.getMediaStreamTrack().getSettings().deviceId;
      const device = cameras.find((item) => item.label.toLowerCase().includes(nextFacing === 'user' ? 'front' : 'back') && item.deviceId !== activeDeviceId)
        ?? cameras.find((item) => item.deviceId !== activeDeviceId);
      if (!device) { setError('Kamera lain tidak ditemukan.'); return; }
      await track.setDevice(device.deviceId);
      setCameraFacing(nextFacing);
    } catch (e) { setError(e instanceof Error ? e.message : 'Gagal mengganti kamera'); }
  }

  async function logout() {
    const activeId = liveIdRef.current;
    await stopTracks();
    if (activeId != null) await api.post(`/api/live/${activeId}/end`).catch(() => undefined);
    liveIdRef.current = null;
    saveSession(null);
    setSignedIn(false); setProfile(null); setIsLive(false); setLiveId(null);
  }

  if (!signedIn) return <main className="auth-shell">
    <section className="login-card">
      <div className="brand-mark"><span>A</span><i>LIVE</i></div>
      <p className="eyebrow">HOST STUDIO</p>
      <h1>Masuk ke Amora</h1>
      <p className="muted">Studio siaran khusus Host Amora Live.</p>
      <form onSubmit={handleLogin}>
        <label>ID Host / Username</label>
        <input value={loginId} onChange={(e) => setLoginId(e.target.value)} autoComplete="username" required placeholder="Masukkan ID atau username" />
        <label>Password</label>
        <input value={password} onChange={(e) => setPassword(e.target.value)} type="password" autoComplete="current-password" required placeholder="Masukkan password" />
        {error && <p className="error">{error}</p>}
        <button className="primary full" disabled={busy}>{busy ? 'Memproses…' : 'Masuk'}</button>
      </form>
      <div className="security-note"><ShieldCheck size={17}/> Login PWA akan menggantikan sesi aktif di perangkat lain.</div>
    </section>
    <footer>AMORA LIVE · HOST STUDIO</footer>
  </main>;

  return <main className="studio-shell">
    <header className="topbar">
      <div className="brand-small"><span>A</span><b>AMORA <em>LIVE</em></b></div>
      <button className="icon-button" onClick={logout} aria-label="Keluar"><LogOut size={19}/></button>
    </header>
    <section className="welcome">
      <div><p className="eyebrow">HOST STUDIO</p><h1>Halo, {profile?.displayName || profile?.username || 'Host'}!</h1><p className="muted">Siapkan kamera dan mulai siaranmu.</p></div>
      <span className="host-pill"><ShieldCheck size={14}/> HOST</span>
    </section>
    <section className="preview-card">
      <div className="video-stage">
        <div ref={videoElement} className="video-mount"/>
        {!isLive && <div className="camera-placeholder"><div className="camera-icon"><Video size={34}/></div><b>Pratinjau kamera</b><span>Video akan muncul saat kamu memulai Live</span></div>}
        {isLive && <div className="live-label"><span/> LIVE</div>}
        <div className="stage-brand">AMORA LIVE</div>
      </div>
      <div className="preview-footer"><span><span className={isLive ? 'dot online' : 'dot'}/>{status}</span><span>{provider === 'agora' ? 'AGORA WEB' : provider === 'mediamtx' ? 'MEDIAMTX' : 'MEMERIKSA…'}</span></div>
    </section>
    {!isLive ? <form className="start-panel" onSubmit={startLive}>
      <label>Judul Live</label>
      <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} placeholder="Contoh: Ngobrol santai bareng kalian…" />
      <div className="hint-row"><Sparkles size={15}/> Pastikan pencahayaan dan koneksi internet stabil.</div>
      {error && <p className="error">{error}</p>}
      <button className="primary full" disabled={busy || provider === undefined}><Radio size={18}/>{busy ? 'Menyiapkan Live…' : 'Mulai Live'}</button>
    </form> : <section className="live-controls">
      <p className="live-caption">Siaran sedang berlangsung</p>
      <div className="control-row">
        <button className="control-button" onClick={() => { audioRef.current?.setMuted(!muted); setMuted(!muted); }}><span>{muted ? <MicOff/> : <Mic/>}</span>{muted ? 'Nyalakan suara' : 'Bisukan'}</button>
        <button className="control-button" onClick={switchCamera}><span><Camera/></span>Balik kamera</button>
        <button className="control-button danger" disabled={busy} onClick={endLive}><span><CircleStop/></span>Akhiri Live</button>
      </div>
      {error && <p className="error">{error}</p>}
    </section>}
    <section className="notice"><CameraOff size={17}/><p>Untuk tahap awal, Host Studio menyediakan siaran kamera dan mikrofon. Beauty Tencent, PK, gift, dan fitur lanjutan akan diintegrasikan setelah uji Live iPhone berhasil.</p></section>
    <footer>AMORA LIVE · HOST STUDIO · {new Date().getFullYear()}</footer>
  </main>;
}
