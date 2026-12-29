import { useCallback, useEffect, useRef, useState } from 'react';
import AgoraRTC, { type IAgoraRTCClient, type ICameraVideoTrack, type IMicrophoneAudioTrack } from 'agora-rtc-sdk-ng';
import { Download, Camera, CircleStop, LogOut, MessageCircle, Mic, MicOff, Radio, ShieldCheck, Sparkles, UserRound, Video, Crown, Globe, Zap, Gem, Heart, Eye, Send, ArrowLeft, Trash2, CheckCircle2, UserPlus, UserCheck } from 'lucide-react';
import { api, login, request, restoreSession, saveSession } from './api';
import { io } from 'socket.io-client';
import GiftAlphaVideo from './GiftAlphaVideo';

type HostProfile = { id: number; displayName?: string; username?: string; role: string; avatarUrl?: string };
type LiveMine = { current: { id: number; status: string } | null; provider?: 'agora' | 'mediamtx'; agoraAppId?: string | null };
type LiveIngest = { id: number; provider: 'agora' | 'mediamtx'; agora?: { appId: string; channel: string; uid: number; token: string | null } };
type Tab = 'home' | 'moments' | 'live' | 'messages' | 'me';
type Filter = 'all' | 'new' | 'online';
type Moment = { id:number; body:string|null; imageUrl:string|null; views:number; likes:number; comments:number; liked:boolean; createdAt:string; status:'pending'|'approved'|'rejected'; rejectReason:string|null; host:{id:number;displayName:string;avatarUrl:string|null;verified:boolean} };
type MomentComment = { id:number; body:string; createdAt:string; user:{id:number;displayName:string;avatarUrl:string|null;verified:boolean;role:string;level:number|null} };
type Conversation = { id:number; role:string; peer?:{id:number;displayName:string;avatarUrl:string|null;online:boolean}; unread:number; lastMessagePreview:string|null };
type ChatGift = { id?:number; name?:string; icon?:string|null; imageUrl?:string|null; animationUrl?:string|null; animationBlend?:boolean; animationAlphaUrl?:string|null; animationAlphaLayout?:string|null; soundUrl?:string|null; category?:string|null; price?:number|null; count?:number|null; hostIncome?:number|null };
type BeforeInstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }> };
type ChatMessage = { id:number; conversationId?:number; senderId:number|null; type:string; body:string|null; createdAt:string; gift?:ChatGift|null; hostIncome?:number|null; price?:number; mediaPrice:number; mediaPrivate:boolean; mediaUrl?:string|null; mediaUnlocked?:boolean; mediaReview?:string|null; }
function chatGiftOf(message: ChatMessage): ChatGift | null { return (message as ChatMessage & { gift?: ChatGift | null }).gift ?? null; }
type GiftItem = { id:number; name:string; icon:string|null; imageUrl:string|null; price:number; category:string; jackpot?:boolean; hostIncome?:number|null };
type PublicUser = { id: string | number; displayName?: string; username?: string; name?: string; age?: number | null; avatarUrl?: string | null; avatar?: string; country?: string; countryCode?: string | null; isOnline?: boolean; online?: boolean; level?: number | null; vip?: number | null; vipLevel?: number | null; checkinFrame?: number | null; frameChoice?: 'vip'|'checkin'|null; bio?: string | null; followingCount?: number; followerCount?: number; likesCount?: number; followers?: number; following?: number; likes?: number; isLiked?: boolean; isFollowing?: boolean; lastActiveAt?: string | null; };


const HOME_ASSET = 'https://raw.githubusercontent.com/chatmeapp1/Ngedate/main/app/assets/home/';
const API_ORIGIN = import.meta.env.VITE_API_BASE || 'https://api.amoralive.net';
function mediaAssetUrl(value: string) { if (!value) return ''; const markdown = value.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/); const clean = (markdown?.[2] || value).trim(); try { return new URL(clean, API_ORIGIN).toString(); } catch { return clean; } }
const tabs: { id: Tab; label: string; asset: string }[] = [
  { id: 'home', label: 'Beranda', asset: 'tab_home.webp' },
  { id: 'moments', label: 'Momen', asset: 'tab_gallery.webp' },
  { id: 'live', label: 'Live', asset: 'tab_heart.webp' },
  { id: 'messages', label: 'Pesan', asset: 'tab_chat.webp' },
  { id: 'me', label: 'Saya', asset: 'tab_profile.webp' },
];

function ChartBars(){ return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V13M10 20V7M16 20V3"/></svg>; }

export default function App() {
  const [signedIn, setSignedIn] = useState(restoreSession());
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isPwaInstalled, setIsPwaInstalled] = useState(false);
  const [showInstallHelp, setShowInstallHelp] = useState(false);
  const isIosDevice = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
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
  const [selectedUser, setSelectedUser] = useState<PublicUser | null>(null);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState('');
  const [momentTab, setMomentTab] = useState<'popular'|'new'|'mine'>('popular');
  const [moments, setMoments] = useState<Moment[]>([]);
  const [momentsLoading, setMomentsLoading] = useState(false);
  const [momentsError, setMomentsError] = useState('');
  const [selectedMoment, setSelectedMoment] = useState<Moment|null>(null);
  const [momentComments, setMomentComments] = useState<MomentComment[]>([]);
  const [momentComment, setMomentComment] = useState('');
  const [conversations,setConversations]=useState<Conversation[]>([]);
  const [messageSection,setMessageSection]=useState<'chats'|'strangers'>('chats');
  const [activeConversation,setActiveConversation]=useState<Conversation|null>(null);
  const [chatMessages,setChatMessages]=useState<ChatMessage[]>([]);
  const [chatText,setChatText]=useState('');
  const [chatBusy,setChatBusy]=useState(false);
  const [chatError,setChatError]=useState('');
  const [giftOpen,setGiftOpen]=useState(false);
  const [giftItems,setGiftItems]=useState<GiftItem[]>([]);
  const [giftCelebration,setGiftCelebration]=useState<ChatMessage|null>(null);
  const [giftCategory,setGiftCategory]=useState<'popular'|'luxury'>('popular');
  const [privateOpen,setPrivateOpen]=useState(false);
  const [privatePrice,setPrivatePrice]=useState('500');
  const [privateKind,setPrivateKind]=useState<'image'|'video'>('image');
  const [emojiOpen,setEmojiOpen]=useState(false);
  const [momentBusy, setMomentBusy] = useState(false);
  const videoElement = useRef<HTMLDivElement>(null);
  const clientRef = useRef<IAgoraRTCClient | null>(null);
  const audioRef = useRef<IMicrophoneAudioTrack | null>(null);
  const videoRef = useRef<ICameraVideoTrack | null>(null);
  const liveIdRef = useRef<number | null>(null);
  const activeConversationRef = useRef<Conversation | null>(null);
  const profileIdRef = useRef<number | null>(null);
  activeConversationRef.current = activeConversation;
  profileIdRef.current = profile?.id ?? null;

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
    const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    setIsPwaInstalled(standalone);
    const onBeforeInstall = (event: Event) => { event.preventDefault(); setInstallPrompt(event as BeforeInstallPromptEvent); };
    const onInstalled = () => { setIsPwaInstalled(true); setInstallPrompt(null); setShowInstallHelp(false); };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => { window.removeEventListener('beforeinstallprompt', onBeforeInstall); window.removeEventListener('appinstalled', onInstalled); };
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
    if (!signedIn || tab !== 'moments' || selectedMoment) return;
    let active = true;
    setMomentsLoading(true); setMomentsError('');
    api.get<{items:Moment[];hasMore:boolean}>('/api/moments?tab=' + momentTab)
      .then((r) => { if (active) setMoments(r.items); })
      .catch((e:unknown) => { if (active) setMomentsError(e instanceof Error ? e.message : 'Gagal memuat Momen'); })
      .finally(() => { if (active) setMomentsLoading(false); });
    return () => { active = false; };
  }, [signedIn, tab, momentTab, selectedMoment]);

  async function openMoment(moment:Moment) {
    setSelectedMoment(moment); setMomentComments([]);
    try {
      const detail = await api.get<Moment>('/api/moments/' + moment.id);
      setSelectedMoment(detail);
      const comments = await api.get<MomentComment[]>('/api/moments/' + moment.id + '/comments');
      setMomentComments(comments);
    } catch (e) { setMomentsError(e instanceof Error ? e.message : 'Gagal membuka Momen'); }
  }
  async function likeMoment() {
    if (!selectedMoment) return;
    const current = selectedMoment;
    setSelectedMoment({...current,liked:!current.liked,likes:current.likes+(current.liked?-1:1)});
    try {
      const result = await api.post<{liked:boolean;likes:number}>('/api/moments/' + current.id + '/like');
      setSelectedMoment((m)=>m?{...m,liked:result.liked,likes:result.likes}:m);
    } catch { setSelectedMoment(current); }
  }
  async function sendMomentComment() {
    if (!selectedMoment || !momentComment.trim() || momentBusy) return;
    setMomentBusy(true);
    try {
      await api.post('/api/moments/' + selectedMoment.id + '/comments',{body:momentComment.trim()});
      setMomentComment('');
      const comments = await api.get<MomentComment[]>('/api/moments/' + selectedMoment.id + '/comments');
      setMomentComments(comments);
      setSelectedMoment((m)=>m?{...m,comments:m.comments+1}:m);
    } catch(e) { setMomentsError(e instanceof Error?e.message:'Komentar gagal dikirim'); }
    finally { setMomentBusy(false); }
  }
  async function deleteMoment() {
    if (!selectedMoment || selectedMoment.host.id !== profile?.id || momentBusy) return;
    if (!window.confirm('Hapus Momen ini?')) return;
    setMomentBusy(true);
    try { await api.del('/api/moments/' + selectedMoment.id); setSelectedMoment(null); setMoments((items)=>items.filter((m)=>m.id!==selectedMoment.id)); }
    catch(e) { setMomentsError(e instanceof Error?e.message:'Gagal menghapus Momen'); }
    finally { setMomentBusy(false); }
  }

  useEffect(() => {
    if (!isLive || liveId == null) return;
    const timer = window.setInterval(() => {
      api.post(`/api/live/${liveId}/heartbeat`).catch(() => setStatus('Koneksi terganggu — mencoba menyambung kembali'));
    }, 20000);
    return () => window.clearInterval(timer);
  }, [isLive, liveId]);
  useEffect(() => () => { void stopTracks(); }, [stopTracks]);

  useEffect(() => {
    if (!selectedUser) return;
    let active = true;
    api.get<PublicUser>(`/api/members/${selectedUser.id}`)
      .then((detail) => { if (active) setSelectedUser((current) => current && String(current.id) === String(detail.id) ? { ...current, ...detail } : current); })
      .catch((e: unknown) => { if (active) setUsersError(e instanceof Error ? e.message : 'Gagal memuat profil pengguna'); });
    return () => { active = false; };
  }, [selectedUser?.id]);


  // Socket listener tunggal untuk seluruh sesi. Ref mencegah stale closure saat chat dibuka/ditutup.
  useEffect(() => {
    if (!signedIn) return;
    const raw = localStorage.getItem('amora.anchor.session');
    let accessToken = '';
    try { accessToken = raw ? (JSON.parse(raw) as {accessToken?:string}).accessToken || '' : ''; } catch { accessToken = ''; }
    if (!accessToken) return;

    let alive = true;
    const socket = io(API_ORIGIN, {
      transports: ['websocket'],
      auth: { token: accessToken },
      reconnection: true,
      reconnectionDelayMax: 10000,
    });

    const syncAfterConnect = async () => {
      if (!alive) return;
      try {
        const list = await api.get<Conversation[]>('/api/conversations');
        if (!alive) return;
        setConversations(list);
        const currentId = activeConversationRef.current?.id;
        if (currentId) {
          const latest = await api.get<ChatMessage[]>('/api/conversations/' + currentId + '/messages?limit=100');
          if (!alive || activeConversationRef.current?.id !== currentId) return;
          setChatMessages(latest);
          await api.post('/api/conversations/' + currentId + '/read').catch(() => undefined);
        }
      } catch { /* polling tetap menjadi cadangan */ }
    };

    const onNewMessage = async (event: {conversationId?:number;message?:ChatMessage;conversation?:Conversation} | ChatMessage) => {
      const wrapped = event as {conversationId?:number;message?:ChatMessage;conversation?:Conversation};
      const message = wrapped?.message || event as ChatMessage;
      const conversationId = Number(wrapped?.conversationId ?? message?.conversationId);
      if (!alive || !message || !Number.isFinite(conversationId) || !message.id) return;

      const isGift = String(message.type || '').toLowerCase() === 'gift' || !!message.gift;
      const normalizedMessage = {...message, type: isGift ? 'gift' : message.type};
      if (wrapped.conversation) {
        setConversations(current => [
          {...wrapped.conversation!, unread: activeConversationRef.current?.id === conversationId ? 0 : wrapped.conversation!.unread},
          ...current.filter(c => c.id !== conversationId),
        ]);
      } else {
        setConversations(current => current.map(c => c.id === conversationId
          ? {...c, lastMessagePreview: normalizedMessage.body || (isGift ? '🎁 Gift' : c.lastMessagePreview)}
          : c));
      }

      if (activeConversationRef.current?.id === conversationId) {
        setChatMessages(current => current.some(m => m.id === normalizedMessage.id)
          ? current.map(m => m.id === normalizedMessage.id ? {...m, ...normalizedMessage} : m)
          : [...current, normalizedMessage].sort((x,y) => new Date(x.createdAt).getTime() - new Date(y.createdAt).getTime()));

        // Ambil ulang data dari API agar objek gift (gambar, video animasi, diamond) lengkap.
        if (isGift) {
          try {
            const latest = await api.get<ChatMessage[]>('/api/conversations/' + conversationId + '/messages?limit=100');
            if (!alive || activeConversationRef.current?.id !== conversationId) return;
            setChatMessages(current => {
              const byId = new Map<number, ChatMessage>();
              [...current, ...latest].forEach(item => byId.set(item.id, item));
              return [...byId.values()].sort((x,y) => new Date(x.createdAt).getTime() - new Date(y.createdAt).getTime());
            });
            const fullGift = latest.find(item => item.id === normalizedMessage.id) || normalizedMessage;
            if (fullGift.senderId !== profileIdRef.current) setGiftCelebration({...fullGift, type:'gift'});
          } catch {
            if (normalizedMessage.senderId !== profileIdRef.current) setGiftCelebration({...normalizedMessage, type:'gift'});
          }
        }
        if (normalizedMessage.senderId !== profileIdRef.current) {
          api.post('/api/conversations/' + conversationId + '/read').catch(() => undefined);
        }
      }
    };

    socket.on('connect', syncAfterConnect);
    socket.on('message:new', onNewMessage);
    socket.on('connect_error', () => {
      // Polling tetap menjadi cadangan jika socket gagal tersambung.
    });

    return () => {
      alive = false;
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [signedIn]);

  // Polling ringan agar inbox dan chat PWA diperbarui tanpa buka-tutup halaman.
  useEffect(() => {
    if (!signedIn || tab !== 'messages') return;
    let active = true;
    let loading = false;
    const syncMessages = async () => {
      if (loading || !active) return;
      loading = true;
      try {
        const list = await api.get<Conversation[]>('/api/conversations');
        if (!active) return;
        setConversations(list);
        if (activeConversation) {
          const latest = await api.get<ChatMessage[]>('/api/conversations/' + activeConversation.id + '/messages?limit=100');
          if (!active) return;
          setChatMessages(current => {
            const byId = new Map<number, ChatMessage>();
            [...current, ...latest].forEach(message => byId.set(message.id, message));
            return [...byId.values()].sort((x,y) => new Date(x.createdAt).getTime() - new Date(y.createdAt).getTime());
          });
          if (latest.some(message => message.senderId !== profile?.id)) {
            api.post('/api/conversations/' + activeConversation.id + '/read').catch(() => undefined);
          }
        }
      } catch (e) {
        if (active) setChatError(e instanceof Error ? e.message : 'Gagal memperbarui pesan');
      } finally { loading = false; }
    };
    void syncMessages();

    // Android/Chrome may suspend timers and WebSocket while PWA is backgrounded.
    // Force an immediate inbox + open-chat refresh as soon as it returns foreground.
    const refreshOnReturn = () => {
      if (document.visibilityState === 'visible') void syncMessages();
    };
    document.addEventListener('visibilitychange', refreshOnReturn);
    window.addEventListener('focus', refreshOnReturn);
    window.addEventListener('pageshow', refreshOnReturn);

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void syncMessages();
    }, activeConversation ? 1800 : 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshOnReturn);
      window.removeEventListener('focus', refreshOnReturn);
      window.removeEventListener('pageshow', refreshOnReturn);
    };
  }, [signedIn, tab, activeConversation?.id, profile?.id]);
  async function backToInbox(){
    setActiveConversation(null);
    setChatError('');
    try {
      const latest = await api.get<Conversation[]>('/api/conversations');
      setConversations(latest);
    } catch (e) {
      setChatError(e instanceof Error ? e.message : 'Gagal memperbarui daftar pesan');
    }
  }
  async function openConversation(conv:Conversation){setChatBusy(true);setChatError('');try{const pair=await Promise.all([api.get<Conversation>('/api/conversations/'+conv.id),api.get<ChatMessage[]>('/api/conversations/'+conv.id+'/messages?limit=30')]);setActiveConversation(pair[0]);setChatMessages(pair[1]);await api.post('/api/conversations/'+conv.id+'/read');}catch(e){setChatError(e instanceof Error?e.message:'Gagal membuka chat');}finally{setChatBusy(false);}}
  async function startConversation(user:PublicUser){setChatBusy(true);try{const conv=await api.post<Conversation>('/api/conversations',{userId:Number(user.id)});setSelectedUser(null);setTab('messages');await openConversation(conv);}catch(e){setChatError(e instanceof Error?e.message:'Gagal memulai chat');setTab('messages');}finally{setChatBusy(false);}}
  async function sendChatMessage(e:React.FormEvent){e.preventDefault();if(!activeConversation||!chatText.trim()||chatBusy)return;setChatBusy(true);try{const r=await api.post<{message:ChatMessage}>('/api/conversations/'+activeConversation.id+'/messages',{body:chatText.trim()});setChatMessages(old=>old.concat(r.message));setChatText('');}catch(e){setChatError(e instanceof Error?e.message:'Pesan gagal dikirim');}finally{setChatBusy(false);}}
  async function loadGiftPanel(){setGiftOpen(true);if(giftItems.length)return;try{setGiftItems(await api.get<GiftItem[]>('/api/gifts'));}catch(e){setChatError(e instanceof Error?e.message:'Gift gagal dimuat');}}
  async function requestGift(g:GiftItem){if(!activeConversation||chatBusy)return;setChatBusy(true);try{const r=await api.post<{message:ChatMessage}>('/api/conversations/'+activeConversation.id+'/gift-requests',{giftId:g.id});setChatMessages(old=>old.concat(r.message));setGiftOpen(false);}catch(e){setChatError(e instanceof Error?e.message:'Permintaan gift gagal');}finally{setChatBusy(false);}}
  async function sendPrivateMedia(file:File){if(!activeConversation||chatBusy)return;const fd=new FormData();fd.append('file',file);fd.append('price',String(Math.max(0,Number(privatePrice)||0)));setChatBusy(true);try{const r=await request<{message:ChatMessage}>('/api/conversations/'+activeConversation.id+'/private-media',{method:'POST',body:fd});setChatMessages(old=>old.concat(r.message));setPrivateOpen(false);}catch(e){setChatError(e instanceof Error?e.message:'Media privat gagal dikirim');}finally{setChatBusy(false);}}
  async function installPwa() {
    if (!installPrompt) { setShowInstallHelp((visible) => !visible); return; }
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      setInstallPrompt(null);
      if (choice.outcome === 'accepted') setShowInstallHelp(false);
      else setShowInstallHelp(true);
    } catch { setShowInstallHelp(true); }
  }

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

  async function toggleProfileLike() {
    if (!selectedUser) return;
    const current = selectedUser;
    const wasLiked = !!current.isLiked;
    setSelectedUser({ ...current, isLiked: !wasLiked, likes: Math.max(0, Number(current.likes ?? current.likesCount ?? 0) + (wasLiked ? -1 : 1)), likesCount: Math.max(0, Number(current.likes ?? current.likesCount ?? 0) + (wasLiked ? -1 : 1)) });
    try {
      const result = wasLiked
        ? await api.del<{ isLiked: boolean; likes: number }>(`/api/users/${current.id}/like`)
        : await api.post<{ isLiked: boolean; likes: number; matched?: boolean }>(`/api/users/${current.id}/like`);
      setSelectedUser((u) => u && String(u.id) === String(current.id) ? { ...u, isLiked: result.isLiked, likes: result.likes, likesCount: result.likes } : u);
    } catch (e) {
      setSelectedUser(current);
      setUsersError(e instanceof Error ? e.message : 'Gagal memperbarui suka');
    }
  }

  async function toggleProfileFollow() {
    if (!selectedUser) return;
    const current = selectedUser;
    const wasFollowing = !!current.isFollowing;
    const count = Number(current.followers ?? current.followerCount ?? 0);
    setSelectedUser({ ...current, isFollowing: !wasFollowing, followers: Math.max(0, count + (wasFollowing ? -1 : 1)), followerCount: Math.max(0, count + (wasFollowing ? -1 : 1)) });
    try {
      const result = wasFollowing
        ? await api.del<{ isFollowing: boolean; followers: number; likes: number }>(`/api/users/${current.id}/follow`)
        : await api.post<{ isFollowing: boolean; followers: number; likes: number }>(`/api/users/${current.id}/follow`);
      setSelectedUser((u) => u && String(u.id) === String(current.id) ? { ...u, isFollowing: result.isFollowing, followers: result.followers, followerCount: result.followers } : u);
    } catch (e) {
      setSelectedUser(current);
      setUsersError(e instanceof Error ? e.message : 'Gagal memperbarui ikuti');
    }
  }
  return <main className={`app-shell ${tab === 'moments' && selectedMoment ? 'moment-detail-open' : ''} ${selectedUser ? 'profile-open' : ''}`}>
    <div className="app-scroll">
      {!isPwaInstalled && <aside className="pwa-install-banner">
        <div className="pwa-install-copy">
          <span className="pwa-install-icon"><Download size={20}/></span>
          <span><b>Install Amora Live</b><small>Pasang aplikasi agar Host mudah membuka Live Studio.</small></span>
        </div>
        <button type="button" className="pwa-install-button" onClick={() => void installPwa()}>{installPrompt ? 'INSTALL' : 'CARA INSTALL'}</button>
        {showInstallHelp && <div className="pwa-install-help">
          {isIosDevice ? 'Di Safari, ketuk Bagikan lalu pilih “Add to Home Screen” / “Tambahkan ke Layar Utama”.' : 'Di Chrome, ketuk menu ⋮ di kanan atas lalu pilih “Install app” / “Tambahkan ke layar utama”.'}
          <button type="button" onClick={() => setShowInstallHelp(false)} aria-label="Tutup petunjuk install">Tutup</button>
        </div>}
      </aside>}
      <header className={`home-header ${tab === 'moments' || tab === 'messages' ? 'moments-hidden' : ''}`}>
        <div className="amora-wordmark"><img src={HOME_ASSET + 'logo.webp'} alt="Amora"/></div>
        <div className="header-actions"><button aria-label="Peringkat"><img src={HOME_ASSET + 'trophy.webp'} alt=""/></button><button aria-label="Cari"><img src={HOME_ASSET + 'search.webp'} alt=""/></button></div>
        <p>Sapa pengguna yang sedang online</p>
      </header>
      {selectedUser ? <section className="public-profile">
        <div className="profile-hero" style={avatar(selectedUser)?{backgroundImage:`linear-gradient(180deg,#13092322,#160b2bf2),url("${avatar(selectedUser)}")`}:undefined}>
          <button className="profile-back" onClick={()=>setSelectedUser(null)} aria-label="Kembali"><ArrowLeft/></button>
          <button className="profile-more" aria-label="Lainnya">•••</button>
          <div className="profile-identity">
            {(() => { const vip = Math.max(0, Math.min(5, Number(selectedUser.vipLevel ?? selectedUser.vip ?? 0))); const holes = [0, 0.5, 0.55, 0.53, 0.66, 0.48]; const outer = vip ? (40 / holes[vip]) * 0.97 : 40; return <div className="profile-avatar-wrap"><div className="profile-crest">{avatar(selectedUser)?<img src={avatar(selectedUser)} alt=""/>:<UserRound/>}</div>{vip > 0 && <img className="profile-avatar-frame" src={`https://raw.githubusercontent.com/chatmeapp1/Ngedate/main/app/assets/vip/frame${vip}.png`} alt="" style={{width:outer,height:outer}}/>}</div>; })()}
            <div className="profile-name-row"><h1>{userName(selectedUser)}</h1>{selectedUser.age!=null&&<span>{selectedUser.age}</span>}
              {selectedUser.level!=null&&<span className={`level-badge level-${Math.max(0,Math.min(10,selectedUser.level))}`}><Gem size={12}/>{selectedUser.level}</span>}
              {(selectedUser.vip||selectedUser.vipLevel)&&<span className="vip-badge"><Crown size={12}/> VIP {selectedUser.vip||selectedUser.vipLevel}</span>}
            </div>
            <div className="profile-chips"><span>🇮🇩 {selectedUser.country||selectedUser.countryCode||'Indonesia'}</span><span><i className={selectedUser.isOnline||selectedUser.online?'online-dot':''}/>{selectedUser.isOnline||selectedUser.online?'Online':'Aktif baru-baru ini'}</span></div>
            <span className="profile-id">ID {selectedUser.id}</span>
          </div>
        </div>
        <div className="profile-content">
          <div className="profile-stats"><div><b>{selectedUser.following??selectedUser.followingCount??0}</b><span>Mengikuti</span></div><div><b>{selectedUser.followers??selectedUser.followerCount??0}</b><span>Pengikut</span></div><div><b>{selectedUser.likes??selectedUser.likesCount??0}</b><span>Disukai</span></div></div>
          <p className="profile-bio">{selectedUser.bio||'Belum ada bio'}</p>
          <div className="profile-note"><Sparkles size={17}/><span>Sapaanmu gratis. Kalau pengguna membalas, koin mereka ditahan dan masuk ke kamu setelah kamu membalas lagi.</span></div>
        </div>
        <div className="profile-actions"><button className={`profile-like ${selectedUser.isLiked ? "is-liked" : ""}`} aria-label={selectedUser.isLiked ? "Batal sukai" : "Sukai"} onClick={toggleProfileLike}><Heart fill={selectedUser.isLiked ? "currentColor" : "none"}/></button><button className={`profile-follow ${selectedUser.isFollowing ? "is-following" : ""}`} aria-label={selectedUser.isFollowing ? "Berhenti mengikuti" : "Ikuti"} onClick={toggleProfileFollow}>{selectedUser.isFollowing ? <UserCheck/> : <UserPlus/>}<span>{selectedUser.isFollowing ? "Diikuti" : "Ikuti"}</span></button><button className="profile-message" onClick={()=>void startConversation(selectedUser)}><MessageCircle size={19}/> Sapa sekarang · Gratis</button></div>
      </section> : tab === 'home' && <>
        <div className="filter-tabs">
          <button className={filter === 'all' ? 'selected' : ''} onClick={() => setFilter('all')}><Globe/>Semua</button>
          <button className={filter === 'new' ? 'selected' : ''} onClick={() => setFilter('new')}><Zap/>Baru</button>
          <button className={filter === 'online' ? 'selected' : ''} onClick={() => setFilter('online')}><span className="online-ring"/>Online</button>
        </div>
        {usersLoading ? <div className="home-state">Memuat pengguna Amora…</div> : usersError ? <div className="home-state"><p>{usersError}</p><button onClick={() => setTab('home')}>Coba lagi</button><small>Endpoint daftar pengguna perlu disesuaikan dengan API aplikasi utama.</small></div> :
          visibleUsers.length ? <div className="user-grid">{visibleUsers.map((u) => <article className="user-card" key={u.id}>
            {avatar(u) ? <img className="user-card-photo" src={avatar(u)} alt={userName(u)} onClick={()=>setSelectedUser(u)}/> : <div className="user-avatar-fallback" onClick={()=>setSelectedUser(u)}>{userName(u).slice(0,1).toUpperCase()}</div>}
            <div className="country-chip">🇮🇩 {u.country || u.countryCode || 'Indonesia'}</div>
            <span className={u.isOnline || u.online ? 'user-online active' : 'user-online'}/>
            <div className="user-meta"><div className="member-badges">{u.level != null ? <span className={`level-badge level-${Math.max(0, Math.min(10, u.level))}`}><Gem size={10}/> {u.level}</span> : null}{(u.vip || u.vipLevel) ? <span className="vip-badge"><Crown size={10}/> VIP {u.vip || u.vipLevel}</span> : null}</div><div className="member-name"><b>{userName(u)}</b>{u.age ? <span>{u.age}</span> : null}</div></div>
            <button className="user-chat" aria-label={`Pesan ${userName(u)}`} onClick={() => setTab('messages')}><MessageCircle size={19}/></button>
          </article>)}</div> : <div className="home-state">Belum ada pengguna untuk ditampilkan.</div>}
      </>}
      {tab === 'moments' && (selectedMoment ? <section className="moment-detail">
        <header className="moment-detail-header"><button onClick={()=>{setSelectedMoment(null);setMomentsError('');}} aria-label="Kembali"><ArrowLeft/></button><h2>Momen</h2>{selectedMoment.host.id===profile?.id?<button onClick={deleteMoment} disabled={momentBusy} aria-label="Hapus"><Trash2/></button>:<span/>}</header>
        <div className="moment-detail-scroll">
          <div className="moment-author"><div className="moment-avatar">{selectedMoment.host.avatarUrl?<img src={selectedMoment.host.avatarUrl} alt=""/>:<UserRound/>}</div><div className="moment-author-info"><b>{selectedMoment.host.displayName}{selectedMoment.host.verified?<CheckCircle2 size={15}/>:null}</b><span>{new Date(selectedMoment.createdAt).toLocaleDateString('id-ID',{month:'2-digit',day:'2-digit'})} {new Date(selectedMoment.createdAt).toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'})}</span></div><div className="moment-views"><ChartBars/> {selectedMoment.views}</div></div>
          {selectedMoment.body&&<p className="moment-body">{selectedMoment.body}</p>}
          {selectedMoment.body&&<button className="translate-link" type="button">Terjemah</button>}
          {selectedMoment.imageUrl&&<img className="moment-detail-image" src={selectedMoment.imageUrl} alt="Momen"/>}
          {selectedMoment.status!=='approved'&&<p className="moment-status">{selectedMoment.status==='pending'?'Menunggu persetujuan admin':'Ditolak admin'}</p>}
          <div className="moment-stats"><button onClick={likeMoment}><Heart fill={selectedMoment.liked?'currentColor':'none'} className={selectedMoment.liked?'liked':''}/>{selectedMoment.likes}</button><span><MessageCircle/>{selectedMoment.comments}</span><span><Eye/>{selectedMoment.views}</span></div>
          <h3 className="moment-comments-title">Komentar</h3>
          {momentComments.length?momentComments.map((item)=><div className="moment-comment" key={item.id}><div className="moment-comment-avatar">{item.user.avatarUrl?<img src={item.user.avatarUrl} alt=""/>:<UserRound/>}</div><div><b>{item.user.displayName}</b><small>{new Date(item.createdAt).toLocaleString('id-ID')}</small><p>{item.body}</p></div></div>):<p className="moment-no-comments">Belum ada komentar</p>}
        </div>
        <form className="moment-comment-form" onSubmit={(e)=>{e.preventDefault();void sendMomentComment();}}><input value={momentComment} onChange={(e)=>setMomentComment(e.target.value)} placeholder="Tulis komentar…" maxLength={300}/><button disabled={!momentComment.trim()||momentBusy}><Send/></button></form>
        {momentsError&&<p className="moment-inline-error">{momentsError}</p>}
      </section> : <section className="moments-page">
        <h2>Momen</h2><div className="moment-tabs">{([['popular','Populer'],['new','Baru'],['mine','Punya saya']] as const).map(([key,label])=><button key={key} className={momentTab===key?'active':''} onClick={()=>setMomentTab(key)}>{label}</button>)}</div>
        {momentsLoading?<div className="moments-empty">Memuat Momen…</div>:momentsError?<div className="moments-empty">{momentsError}<button onClick={()=>setMomentTab(momentTab)}>Coba lagi</button></div>:moments.length?<div className="moment-grid">{moments.map((m)=> <button className="moment-card" key={m.id} onClick={()=>void openMoment(m)}><span className="moment-card-inner">{m.imageUrl?<img src={m.imageUrl} alt="Momen"/>:<span className="moment-text-card">{m.body}</span>}{m.status!=='approved'&&<span className="moment-pending">{m.status==='pending'?'Menunggu persetujuan':'Ditolak'}</span>}<span className="moment-card-foot"><span><ChartBars/>{m.views}</span><span><Heart fill="currentColor"/>{m.likes}</span></span></span></button>)}</div>:<div className="moments-empty">Belum ada Momen</div>}
      </section>)}
      {tab === 'messages' && <section className="messages-page">
{activeConversation ? <>
<header className="chat-header"><button onClick={()=>void backToInbox()} aria-label="Kembali"><ArrowLeft size={18}/></button><div className="chat-peer-avatar">{activeConversation.peer?.avatarUrl ? <img src={activeConversation.peer.avatarUrl} alt=""/> : <UserRound size={17}/>}</div><div className="chat-peer-title"><b>{activeConversation.peer?.displayName || 'Pengguna'}</b><small>{activeConversation.peer?.online ? 'Online' : 'Aktif baru-baru ini'}</small></div></header>
<div className="chat-hint">Pesanmu gratis. Koin masuk saat kamu membalas pesan dari pengguna.</div>
<div className="chat-thread">{chatMessages.map(m=><div key={m.id} className={'chat-bubble '+(m.senderId===profile?.id?'mine':'theirs')}>{(m.type?.toLowerCase()==='gift'||!!m.gift) ? <div className="chat-gift-card"><div className="chat-gift-art"><span>{chatGiftOf(m)?.icon||'🎁'}</span>{chatGiftOf(m)?.imageUrl ? <img className="chat-gift-poster" src={mediaAssetUrl(chatGiftOf(m)!.imageUrl!)} alt={chatGiftOf(m)?.name||'Gift'} loading="eager" decoding="async" onError={e=>{e.currentTarget.style.display='none';}}/> : null}</div><div className="chat-gift-info"><b>{chatGiftOf(m)?.name||m.body?.replace(/\\s*x\\d+$/i,'')||'Gift'} x{chatGiftOf(m)?.count||1}</b><strong>💎 {m.hostIncome ?? chatGiftOf(m)?.hostIncome ?? chatGiftOf(m)?.price ?? 0}</strong></div></div> : m.type==='image'||m.type==='video' ? <div className="chat-private-media">{m.mediaUrl ? (m.type==='video' ? <video className="chat-private-preview" src={mediaAssetUrl(m.mediaUrl)} controls playsInline preload="metadata"/> : <img className="chat-private-preview" src={mediaAssetUrl(m.mediaUrl)} alt="Foto privat" loading="lazy" onError={e=>{e.currentTarget.style.display='none';}}/>) : <span className="chat-private-placeholder">{m.type==='video'?'▶':'▧'}</span>}<div className="chat-private-caption">{!m.mediaUnlocked&&<span>🔒 </span>}{m.mediaUnlocked?'Media terbuka':`Media privat · ${m.mediaPrice||0} koin`}</div></div> : m.type==='giftreq' ? <div className="chat-gift-request"><div><b>🎁 Sayang, bisakah kamu memberiku hadiah?</b><small>Terkirim ✓</small></div>{chatGiftOf(m)?.imageUrl ? <img src={mediaAssetUrl(chatGiftOf(m)!.imageUrl!)} alt={chatGiftOf(m)?.name||'Gift'} onError={e=>{e.currentTarget.style.display='none';}}/> : <span>🎁</span>}</div> : m.body}<small>{new Date(m.createdAt).toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'})}</small></div>)}</div>
{emojiOpen && <div className="chat-emoji-panel">{'😀 😃 😄 😁 😆 😅 😂 🤣 😍 🥰 😘 😎 ❤️ 💕 🔥 ✨ 👍 👏 🙏 🎉 🎁 🍔 🐱 ⚽ 💎 👑'.split(' ').map((e,i)=><button type="button" key={i} onClick={()=>setChatText(t=>t+e)}>{e}</button>)}</div>}
<form className="chat-composer" onSubmit={sendChatMessage}><button type="button" className="chat-tool gift-tool" onClick={()=>void loadGiftPanel()} aria-label="Gift">♔</button><button type="button" className="chat-tool lock-tool" onClick={()=>setPrivateOpen(true)} aria-label="Media privat">♙</button><button type="button" className="chat-tool emoji-tool" onClick={()=>setEmojiOpen(v=>!v)} aria-label="Emoji">☻</button><input value={chatText} onChange={e=>setChatText(e.target.value)} placeholder="Tulis pesan..."/><button className="chat-send" disabled={!chatText.trim()||chatBusy}><Send size={16}/></button></form>
</> : <>
<header className="messages-topbar"><h1>Pesan</h1><button type="button" aria-label="Hapus notifikasi"><Trash2 size={22}/></button></header>
<div className="messages-switch"><button type="button" className={messageSection==='chats'?'active':''} onClick={()=>setMessageSection('chats')}><MessageCircle size={17}/> Obrolan</button><button type="button" className={messageSection==='strangers'?'active':''} onClick={()=>setMessageSection('strangers')}><Heart size={17}/> Orang asing</button></div>
<button type="button" className="messages-notice"><span className="notice-bell">♟</span><span><b>Notifikasi</b><small>{conversations.reduce((sum,c)=>sum+c.unread,0)} pemberitahuan baru</small></span>{conversations.some(c=>c.unread>0)&&<i>{conversations.reduce((sum,c)=>sum+c.unread,0)}</i>}</button>
{messageSection==='chats' ? <>
{chatBusy ? <div className="chat-empty">Memuat…</div> : conversations.map(conv=><button className="conversation-row" key={conv.id} onClick={()=>void openConversation(conv)}><span className="chat-peer-avatar">{conv.peer?.avatarUrl ? <img src={conv.peer.avatarUrl} alt=""/> : <UserRound size={18}/>}</span><span className="conversation-copy"><b>{conv.peer?.displayName||'Pengguna'}</b><small>{conv.lastMessagePreview||'Mulai percakapan'}</small></span>{conv.unread>0&&<i>{conv.unread}</i>}</button>)}
{!conversations.length&&!chatBusy&&<div className="chat-empty">Belum ada pesan</div>}
</> : <div className="chat-empty">Belum ada pengguna baru untuk diajak mengobrol.</div>}
</>}
{giftCelebration && <div className="gift-celebration" onClick={()=>setGiftCelebration(null)}><div className="gift-celebration-banner"><b>{activeConversation?.peer?.displayName||'Pengguna'}</b><strong>+{giftCelebration.hostIncome ?? giftCelebration.gift?.price ?? 0} 💎</strong><span>mengirim {giftCelebration.gift?.name||'gift'} ×{giftCelebration.gift?.count||1}</span></div><div className="gift-celebration-art">{giftCelebration.gift?.animationAlphaUrl && giftCelebration.gift?.animationAlphaLayout ? <GiftAlphaVideo className="gift-celebration-alpha" src={mediaAssetUrl(giftCelebration.gift.animationAlphaUrl)} poster={mediaAssetUrl(giftCelebration.gift.imageUrl||'')} layout={giftCelebration.gift.animationAlphaLayout} onEnded={()=>setGiftCelebration(null)}/> : giftCelebration.gift?.animationUrl ? <video src={mediaAssetUrl(giftCelebration.gift.animationUrl)} poster={mediaAssetUrl(giftCelebration.gift.imageUrl||'')} autoPlay muted playsInline onEnded={()=>setGiftCelebration(null)} onError={()=>setGiftCelebration(null)}/> : giftCelebration.gift?.imageUrl ? <img src={mediaAssetUrl(giftCelebration.gift.imageUrl)} alt="Gift"/> : <span>🎁</span>}</div><small>Ketuk untuk menutup</small></div>}{chatError&&<p className="chat-error">{chatError}</p>}
{giftOpen&&<div className="chat-modal-backdrop" onClick={()=>setGiftOpen(false)}><section className="gift-sheet" onClick={e=>e.stopPropagation()}><div className="sheet-grabber"/><header><b>Minta Gift dari {activeConversation?.peer?.displayName||'Pengguna'}</b><button onClick={()=>setGiftOpen(false)}>×</button></header><div className="gift-tabs"><button type="button" className={giftCategory==='popular'?'active':''} onClick={()=>setGiftCategory('popular')}>Populer</button><button type="button" className={giftCategory==='luxury'?'active':''} onClick={()=>setGiftCategory('luxury')}>✨ Mewah</button></div><div className="gift-grid">{giftItems.filter(g=>!g.jackpot && (giftCategory==='luxury' ? (/^(luxury|mewah)$/i.test(g.category||'') || g.price>=10000) : !(/^(luxury|mewah)$/i.test(g.category||'') || g.price>=10000))).map(g=><button type="button" key={g.id} onClick={()=>void requestGift(g)} disabled={chatBusy}><span className="gift-option-art"><b>{g.icon||'🎁'}</b>{g.imageUrl?<img src={mediaAssetUrl(g.imageUrl)} alt={g.name} onError={e=>{e.currentTarget.style.display='none';}}/>:null}</span><b>{g.name}</b><small>💎 {g.hostIncome??g.price}</small></button>)}</div></section></div>}
{privateOpen&&<div className="chat-modal-backdrop" onClick={()=>setPrivateOpen(false)}><section className="private-sheet" onClick={e=>e.stopPropagation()}><div className="sheet-grabber"/><button className="sheet-close" onClick={()=>setPrivateOpen(false)}>×</button><h3>Kirim foto / video privat</h3><p>Pengguna harus membayar koin untuk membukanya.</p><div className="private-kind-row"><button className={privateKind==='image'?'active':''} onClick={()=>setPrivateKind('image')}>Foto</button><button className={privateKind==='video'?'active':''} onClick={()=>setPrivateKind('video')}>Video</button></div><label>Harga buka (koin)</label><input type="number" min="0" value={privatePrice} onChange={e=>setPrivatePrice(e.target.value)}/><div className="private-prices">{[0,100,500,1000,5000].map(n=><button type="button" key={n} onClick={()=>setPrivatePrice(String(n))}>{n===0?'Gratis':n.toLocaleString('id-ID')}</button>)}</div><label className="file-pick">Pilih {privateKind==='image'?'foto':'video'}<input type="file" accept={privateKind==='image'?'image/*':'video/*'} onChange={e=>{const file=e.target.files?.[0];if(file)void sendPrivateMedia(file);e.currentTarget.value='';}}/></label></section></div>}
</section>}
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
