import { useCallback, useEffect, useRef, useState } from 'react';
import AgoraRTC, { type IAgoraRTCClient, type ICameraVideoTrack, type IMicrophoneAudioTrack } from 'agora-rtc-sdk-ng';
import { Camera, CircleStop, Image, LogOut, MessageCircle, Mic, MicOff, Radio, ShieldCheck, Sparkles, UserRound, Video, Crown, Globe, Zap, Gem } from 'lucide-react';
import { api, login, restoreSession, saveSession } from './api';

type HostProfile = { id: number; displayName?: string; username?: string; role: string; avatarUrl?: string };
type LiveMine = { current: { id: number; status: string } | null; provider?: 'agora' | 'mediamtx'; agoraAppId?: string | null };
type LiveIngest = { id: number; provider: 'agora' | 'mediamtx'; agora?: { appId: string; channel: string; uid: number; token: string | null } };
type Tab = 'home' | 'moments' | 'live' | 'messages' | 'me';
type Filter = 'all' | 'new' | 'online';
type PublicUser = { id: string | number; displayName?: string; username?: string; name?: string; age?: number | null; avatarUrl?: string | null; avatar?: string; country?: string; countryCode?: string | null; isOnline?: boolean; online?: boolean; level?: number | null; vip?: number | null; vipLevel?: number | null };

const HOME_ASSET = 'https://raw.githubusercontent.com/chatmeapp1/Ngedate/main/app/assets/home/';
const tabs: { id: Tab; label: string; asset: string }[] = [
  { id: 'home', label: 'Beranda', asset: 'tab_home.webp' },
  { id: 'moments', label: 'Momen', asset: 'tab_gallery.webp' },
  { id: 'live', label: 'Live', asset: 'tab_heart.webp' },
  { id: 'messages', label: 'Pesan', asset: 'tab_chat.webp' },
  { id: 'me', label: 'Saya', asset: 'tab_profile.webp' },
];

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
  const [tab, setTab] = useState<Tab>('home');
  const [filter, setFilter] = useState<Filter>('all');
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState('');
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
    audioRef.current?.close(); videoRef.current?.close();
    audioRef.current = null; videoRef.current = null; clientRef.current = null;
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
      saveSession(null); setSignedIn(false);
    });
  }, [signedIn, loadProfile]);

  useEffect(() => {
    if (!signedIn || tab !== 'home') return;
    let active = true;
    setUsersLoading(true); setUsersError('');
    api.get<PublicUser[]>(`/api/members?tab=${filter}&page=1`)
      .then((list) => {
        if (!active) return;
        setUsers(list);
      })
      .catch((e: unknown) => { if (active) setUsersError(e instanceof Error ? e.message : 'Daftar pengguna belum dapat dimuat.'); })
      .finally(() => { if (active) setUsersLoading(false); });
    return () => { active = false; };
  }, [signedIn, tab, filter]);

  useEffect(() => {
    if (!isLive || liveId == null) return;
    const timer = window.setInterval(() => {
      api.post(`/api/live/${liveId}/heartbeat`).catch(() => setStatus('Koneksi terganggu — mencoba menyambung kembali'));
    }, 20000);
    return () => window.clearInterval(timer);
  }, [isLive, liveId]);
  useEffect(() => () => { void stopTracks(); }, [stopTracks]);

  async function handleLogin(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try { await login(loginId, password); setPassword(''); setSignedIn(true); }
    catch (e) { setError(e instanceof Error ? e.message : 'Login gagal'); }
    finally { setBusy(false); }
  }

  async function startLive(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    let createdId: number | null = null;
    try {
      const mine = await api.get<LiveMine>('/api/live/mine'); setProvider(mine.provider);
      if (mine.provider !== 'agora') throw new Error('Server Live saat ini menggunakan MediaMTX. Host Studio PWA membutuhkan provider Agora Web.');
      if (!mine.agoraAppId) throw new Error('Agora App ID belum tersedia pada server.');
      setStatus('Meminta izin kamera dan mikrofon…');
      const [audio, video] = await AgoraRTC.createMicrophoneAndCameraTracks({ encoderConfig: 'speech_standard' }, { encoderConfig: '480p_1', facingMode: cameraFacing });
      audioRef.current = audio; videoRef.current = video;
      const ingest = await api.post<LiveIngest>('/api/live/start', { title: title.trim() }); createdId = ingest.id;
      if (ingest.provider !== 'agora' || !ingest.agora) throw new Error('Data koneksi Agora dari server tidak lengkap.');
      const client = AgoraRTC.createClient({ mode: 'live', codec: 'vp8' }); clientRef.current = client;
      await client.setClientRole('host'); setStatus('Menghubungkan ke Agora…');
      await client.join(ingest.agora.appId, ingest.agora.channel, ingest.agora.token || null, ingest.agora.uid);
      await client.publish([audio, video]);
      if (videoElement.current) video.play(videoElement.current);
      setLiveId(ingest.id); liveIdRef.current = ingest.id; setIsLive(true); setStatus('Kamu sedang Live');
    } catch (e) {
      await stopTracks();
      if (createdId != null) await api.post(`/api/live/${createdId}/end`).catch(() => undefined);
      setError(e instanceof Error ? e.message : 'Tidak bisa memulai Live'); setStatus('Siaran belum dimulai');
    } finally { setBusy(false); }
  }

  async function endLive() {
    setBusy(true); setError(''); const id = liveIdRef.current; await stopTracks();
    if (id != null) { try { await api.post(`/api/live/${id}/end`); } catch (e) { setError(e instanceof Error ? e.message : 'Gagal mengakhiri Live di server'); } }
    liveIdRef.current = null; setLiveId(null); setIsLive(false); setStatus('Siaran telah berakhir'); setBusy(false);
  }
  async function switchCamera() {
    const track = videoRef.current; if (!track) return;
    try {
      const cameras = await AgoraRTC.getCameras();
      if (cameras.length < 2) { setError('Kamera depan/belakang tidak tersedia.'); return; }
      const nextFacing = cameraFacing === 'user' ? 'environment' : 'user';
      const activeDeviceId = track.getMediaStreamTrack().getSettings().deviceId;
      const device = cameras.find((item) => item.label.toLowerCase().includes(nextFacing === 'user' ? 'front' : 'back') && item.deviceId !== activeDeviceId) ?? cameras.find((item) => item.deviceId !== activeDeviceId);
      if (!device) { setError('Kamera lain tidak ditemukan.'); return; }
      await track.setDevice(device.deviceId); setCameraFacing(nextFacing);
    } catch (e) { setError(e instanceof Error ? e.message : 'Gagal mengganti kamera'); }
  }
  async function logout() {
    const activeId = liveIdRef.current; await stopTracks();
    if (activeId != null) await api.post(`/api/live/${activeId}/end`).catch(() => undefined);
    liveIdRef.current = null; saveSession(null); setSignedIn(false); setProfile(null); setIsLive(false); setLiveId(null);
  }

  if (!signedIn) return <main className="auth-shell"><section className="login-card">
    <div className="brand-mark"><span>A</span><i>LIVE</i></div><p className="eyebrow">HOST STUDIO</p><h1>Masuk ke Amora</h1>
    <p className="muted">Studio siaran khusus Host Amora Live.</p>
    <form onSubmit={handleLogin}><label>ID Host / Username</label><input value={loginId} onChange={(e) => setLoginId(e.target.value)} autoComplete="username" required placeholder="Masukkan ID atau username"/>
      <label>Password</label><input value={password} onChange={(e) => setPassword(e.target.value)} type="password" autoComplete="current-password" required placeholder="Masukkan password"/>
      {error && <p className="error">{error}</p>}<button className="primary full" disabled={busy}>{busy ? 'Memproses…' : 'Masuk'}</button></form>
    <div className="security-note"><ShieldCheck size={17}/> Login PWA akan menggantikan sesi aktif di perangkat lain.</div>
  </section><footer>AMORA LIVE · HOST STUDIO</footer></main>;

  const visibleUsers = users;
  const userName = (u: PublicUser) => u.displayName || u.name || u.username || 'Pengguna Amora';
  const avatar = (u: PublicUser) => u.avatarUrl || u.avatar || '';
  return <main className="app-shell">
    <div className="app-scroll">
      <header className="home-header">
        <div className="amora-wordmark"><img src={HOME_ASSET + 'logo.webp'} alt="Amora"/></div>
        <div className="header-actions"><button aria-label="Peringkat"><img src={HOME_ASSET + 'trophy.webp'} alt=""/></button><button aria-label="Cari"><img src={HOME_ASSET + 'search.webp'} alt=""/></button></div>
        <p>Sapa pengguna yang sedang online</p>
      </header>
      {tab === 'home' && <>
        <div className="filter-tabs">
          <button className={filter === 'all' ? 'selected' : ''} onClick={() => setFilter('all')}><Globe/>Semua</button>
          <button className={filter === 'new' ? 'selected' : ''} onClick={() => setFilter('new')}><Zap/>Baru</button>
          <button className={filter === 'online' ? 'selected' : ''} onClick={() => setFilter('online')}><span className="online-ring"/>Online</button>
        </div>
        {usersLoading ? <div className="home-state">Memuat pengguna Amora…</div> : usersError ? <div className="home-state"><p>{usersError}</p><button onClick={() => setTab('home')}>Coba lagi</button><small>Endpoint daftar pengguna perlu disesuaikan dengan API aplikasi utama.</small></div> :
          visibleUsers.length ? <div className="user-grid">{visibleUsers.map((u) => <article className="user-card" key={u.id}>
            {avatar(u) ? <img src={avatar(u)} alt={userName(u)}/> : <div className="user-avatar-fallback">{userName(u).slice(0,1).toUpperCase()}</div>}
            <div className="country-chip">🇮🇩 {u.country || u.countryCode || 'Indonesia'}</div>
            <span className={u.isOnline || u.online ? 'user-online active' : 'user-online'}/>
            <div className="user-meta"><div className="member-badges">{u.level != null ? <span className={`level-badge level-${Math.max(0, Math.min(10, u.level))}`}><Gem size={10}/> {u.level}</span> : null}{(u.vip || u.vipLevel) ? <span className="vip-badge"><Crown size={10}/> VIP {u.vip || u.vipLevel}</span> : null}</div><div className="member-name"><b>{userName(u)}</b>{u.age ? <span>{u.age}</span> : null}</div></div>
            <button className="user-chat" aria-label={`Pesan ${userName(u)}`} onClick={() => setTab('messages')}><MessageCircle size={19}/></button>
          </article>)}</div> : <div className="home-state">Belum ada pengguna untuk ditampilkan.</div>}
      </>}
      {tab === 'moments' && <section className="simple-page"><Image size={34}/><h2>Momen</h2><p>Fitur Momen akan ditampilkan di sini.</p></section>}
      {tab === 'messages' && <section className="simple-page"><MessageCircle size={34}/><h2>Pesan</h2><p>Menu pesan Amora Live.</p></section>}
      {tab === 'me' && <section className="simple-page"><UserRound size={34}/><h2>{profile?.displayName || profile?.username || 'Host'}</h2><p>Akun Host Amora Live</p><button className="secondary-button" onClick={logout}><LogOut size={17}/> Keluar</button></section>}
      {tab === 'live' && <section className="live-page">
        <div className="live-page-heading"><p className="eyebrow">AMORA LIVE</p><h2>Mulai Siaran</h2><p>Siarkan langsung dari Safari iPhone.</p></div>
        <section className="preview-card"><div className="video-stage"><div ref={videoElement} className="video-mount"/>{!isLive && <div className="camera-placeholder"><div className="camera-icon"><Video size={34}/></div><b>Pratinjau kamera</b><span>Video akan muncul saat kamu memulai Live</span></div>}{isLive && <div className="live-label"><span/> LIVE</div>}<div className="stage-brand">AMORA LIVE</div></div><div className="preview-footer"><span><span className={isLive ? 'dot online' : 'dot'}/>{status}</span><span>{provider === 'agora' ? 'AGORA WEB' : provider === 'mediamtx' ? 'MEDIAMTX' : 'MEMERIKSA…'}</span></div></section>
        {!isLive ? <form className="start-panel" onSubmit={startLive}><label>Judul Live</label><input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} placeholder="Contoh: Ngobrol santai bareng kalian…"/><div className="hint-row"><Sparkles size={15}/> Pastikan pencahayaan dan koneksi internet stabil.</div>{error && <p className="error">{error}</p>}<button className="primary full" disabled={busy || provider === undefined}><Radio size={18}/>{busy ? 'Menyiapkan Live…' : 'Mulai Live'}</button></form> :
          <section className="live-controls"><p className="live-caption">Siaran sedang berlangsung</p><div className="control-row"><button className="control-button" onClick={() => { audioRef.current?.setMuted(!muted); setMuted(!muted); }}><span>{muted ? <MicOff/> : <Mic/>}</span>{muted ? 'Nyalakan suara' : 'Bisukan'}</button><button className="control-button" onClick={switchCamera}><span><Camera/></span>Balik kamera</button><button className="control-button danger" disabled={busy} onClick={endLive}><span><CircleStop/></span>Akhiri Live</button></div>{error && <p className="error">{error}</p>}</section>}
      </section>}
    </div>
    <nav className="bottom-nav">{tabs.map(({id,label,asset}) => <button key={id} className={`nav-item ${tab === id ? 'active' : ''} ${id === 'live' ? 'live-nav' : ''}`} onClick={() => setTab(id)}><span className="nav-icon"><img src={HOME_ASSET + asset} alt=""/></span><small>{label}</small></button>)}</nav>
  </main>;
}
