import { useKeepScreenOn } from '@/lib/keepAwake';
import { Ionicons } from '@expo/vector-icons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Application from 'expo-application';
import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, Keyboard, KeyboardAvoidingView, Linking, Modal, PermissionsAndroid, Platform, Pressable, ScrollView, StyleSheet, Switch, View, useWindowDimensions } from 'react-native';
import { Text, TextInput } from '@/components/I18nText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LiveChatPanel } from '@/components/LiveChatPanel';
import { GameList } from '@/components/GameList';
import { LuckySummaryHost } from '@/components/LuckySummary';
import { LuckyTicker } from '@/components/LuckyTicker';
import { GiftSheet } from '@/components/GiftSheet';
import { LiveSummary } from '@/components/LiveSummary';
import { ChallengeEditor } from '@/components/ChallengeEditor';
import { LiveChallengeList } from '@/components/LiveChallengeList';
import { LiveJoinBanner } from '@/components/LiveJoinBanner';
import { LiveHostMenu } from '@/components/LiveHostMenu';
import { PkInviteSheet, PkIncoming } from '@/components/PkInvite';
import { PkOverlay } from '@/components/PkStage';
import { pkLayout } from '@/lib/pk';
import { LiveNotePill } from '@/components/LiveNotePill';
import { LiveWaHost } from '@/components/LiveWa';
import { useNoCapture } from '@/lib/noCapture';
import { LiveViewers } from '@/components/LiveViewers';
import { LiveStatsRow } from '@/components/LiveStatsRow';
import { HostGuestSeat } from '@/components/LiveGuestSeat';
import { Avatar, GradientButton, ScreenHeader } from '@/components/ui';
import { useAuth } from '@/context/auth';
import { api, errorMessage, getServerUrl, getSiteUrl, imageForm } from '@/lib/api';
import { pickImage } from '@/lib/pickImage';
import { LIVE_WELCOME } from '@/lib/liveNotice';
import { hasLiveKit, LiveKitOpponentView, useLiveKitHost, type LiveKitJoin } from '@/lib/livekitLive';
import { AgoraOpponentView, gpuSupported, hasAgora, hasBeauty, LIVEKIT_BEAUTY, NATURAL_BEAUTY, NO_BEAUTY, useAgoraHost, type Beauty, type BeautyEngine, type ResolutionKey } from '@/lib/agoraLive';
import { tencentBeauty } from '../../../modules/tencent-beauty';
import { storage } from '@/lib/storage';
import { applySavedMakeup } from '@/lib/makeup';
import { hasNativePublisher, NativeLive, useLivePublisher } from '@/lib/livePublisher';
import { onRealtime } from '@/lib/realtime';
import { colors, radius } from '@/lib/theme';
import type { LiveCurrent, LiveIngest, User } from '@/lib/types';
import { useLiveRoom } from '@/lib/useLiveRoom';
import { useHostPresence } from '@/lib/useHostPresence';

function CopyRow({ label, value, secret }: { label: string; value: string; secret?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [show, setShow] = useState(!secret);
  return (
    <View style={s.copyBox}>
      <Text style={s.copyLabel}>{label}</Text>
      <View style={s.copyRow}>
        <Text style={s.copyValue} selectable numberOfLines={2}>
          {show ? value : '••••••••••••••••••••••••••••'}
        </Text>
        {secret ? (
          <Pressable onPress={() => setShow((x) => !x)} hitSlop={8}>
            <Ionicons name={show ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.textSub} />
          </Pressable>
        ) : null}
        <Pressable
          onPress={async () => {
            await Clipboard.setStringAsync(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
          }}
          style={s.copyBtn}
          hitSlop={8}
        >
          <Ionicons name={copied ? 'checkmark' : 'copy-outline'} size={16} color={colors.primaryDark} />
          <Text style={s.copyBtnText}>{copied ? 'Tersalin' : 'Salin'}</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** Host: mulai/akhiri live. Siaran dikirim dari aplikasi RTMP (OBS, Larix, Streamlabs) memakai alamat dan kunci di sini. */
/** detik -> HH:MM:SS (atau MM:SS bila kurang dari sejam) */
function clock(sec: number) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const p = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${p(h)}:${p(m)}:${p(sec % 60)}` : `${p(m)}:${p(sec % 60)}`;
}

// Tanda pemasangan APK: tanda crash Beauty hanya berlaku untuk APK yang sama, jadi APK baru otomatis mencoba lagi.
let stampP: Promise<string> | null = null;
const apkStamp = () => (stampP ??= Application.getLastUpdateTimeAsync().then((d) => String(d.getTime())).catch(() => '0'));

/**
 * Apakah riwayat tutup app (Android 11+) memuat crash sungguhan: 4 = crash Java, 5 = crash native, 6 = ANR.
 * Ditutup sendiri dari daftar aplikasi terbaru (alasan 10) atau dimatikan sistem di latar bukan kesalahan efek kecantikan.
 * null = riwayat tidak bisa dibaca (Android lama / modul tidak ada): pakai pengaman lama.
 */
function recentRealCrash(): boolean | null {
  try {
    const st = tencentBeauty()?.status?.() ?? '';
    const i = st.indexOf('riwayat tutup app:');
    if (i < 0) return null;
    const codes = [...st.slice(i).matchAll(/alasan=(\d+)/g)].map((m) => Number(m[1]));
    if (!codes.length) return null;
    return codes.some((c) => c === 4 || c === 5 || c === 6);
  } catch {
    return null;
  }
}

export default function LiveHost() {
  useKeepScreenOn();
  // Host juga tidak bisa screenshot / rekam layar selama di layar live (video kamera host tetap terkirim normal)
  useNoCapture(true, 'live-host');
  const insets = useSafeAreaInsets();
  const { height: winH } = useWindowDimensions();
  const { user, setUser } = useAuth();
  const [perm, requestPerm] = useCameraPermissions();
  const [front, setFront] = useState(true);
  const [policy, setPolicy] = useState(false);
  const [challengeOpen, setChallengeOpen] = useState(false);
  const [preview, setPreview] = useState(false);
  const [titleToast, setTitleToast] = useState(false);
  const [coverBusy, setCoverBusy] = useState(false);
  const changeCover = async () => {
    const asset = await pickImage([1, 1]);
    if (!asset) return;
    setCoverBusy(true);
    try {
      setUser(await api.post<User>('/api/me/avatar', await imageForm(asset.uri, asset.mimeType)));
      if (user?.role === 'host') Alert.alert('Foto dikirim', 'Foto baru akan tampil setelah dicek admin.');
    } catch (e) {
      Alert.alert('Gagal mengunggah', errorMessage(e));
    } finally {
      setCoverBusy(false);
    }
  };
  useEffect(() => {
    if (!titleToast) return;
    const id = setTimeout(() => setTitleToast(false), 2000);
    return () => clearTimeout(id);
  }, [titleToast]);
  const [setupMenu, setSetupMenu] = useState<null | 'beauty' | 'res'>(null);
  // pratinjau live: tombol-tombolnya berfungsi seperti di siaran sungguhan (tanpa mengirim apa pun)
  const [pvMenu, setPvMenu] = useState(false);
  const [pvGift, setPvGift] = useState(false);
  const [pvEmoji, setPvEmoji] = useState(false);
  const [pvText, setPvText] = useState('');
  const [cur, setCur] = useState<LiveCurrent | null | undefined>(undefined);
  const [ingest, setIngest] = useState<LiveIngest | null>(null);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);

  // Pemancar kamera di dalam app (hanya bila APK memuat modul native); selain itu jalur lama dengan aplikasi RTMP
  const pub = useLivePublisher();
  // Penyedia live dari server: 'agora' (SDK Agora), 'livekit' (server LiveKit sendiri) atau 'mediamtx' (RTMP). Diketahui dari /api/live/mine.
  const [provider, setProvider] = useState<'mediamtx' | 'agora' | 'livekit' | null>(null);
  const [agoraAppId, setAgoraAppId] = useState<string | null>(null);
  const [beautyEngine, setBeautyEngine] = useState<BeautyEngine>('agora');
  const agoraWanted = provider === 'agora' && hasAgora();
  const lkWanted = provider === 'livekit' && hasLiveKit();
  const nativeAvail = agoraWanted || lkWanted || (provider !== 'agora' && provider !== 'livekit' && hasNativePublisher);
  const [micOk, setMicOk] = useState(false);
  const [muted, setMuted] = useState(false);
  const [menu, setMenu] = useState(false);
  const [giftList, setGiftList] = useState(false);
  const [gameList, setGameList] = useState(false); // host hanya melihat daftar game
  // Ringkasan "Live berakhir": tampil setelah siaran yang tadinya berjalan selesai (host, batas durasi, putus, atau admin)
  const [summaryId, setSummaryId] = useState<number | null>(null);
  const lastLiveId = useRef<number | null>(null);
  // Timer siaran: dasar dari server, dihitung maju di HP tiap detik
  const timerBase = useRef({ at: Date.now(), elapsed: 0, remaining: null as number | null });
  const [, setTick] = useState(0);
  const [kbShown, setKbShown] = useState(false);
  const [snapTick, setSnapTick] = useState(0);
  const [pkSheet, setPkSheet] = useState(false);
  const camOk = !!perm?.granted && (!nativeAvail || micOk);
  // Beauty (Tencent) terpisah dari Kecantikan biasa: admin mengizinkan (beautyEngine) dan host memilih sendiri
  const [useGpu, setUseGpu] = useState(false);
  useEffect(() => {
    // Pengaman putaran crash: 'amora.live.try2' = 1 selama Beauty belum terbukti stabil. Bila masih 1 saat app dibuka,
    // berarti app mati ketika Beauty menyala, jadi Beauty dimatikan dulu supaya app bisa dipakai.
    // 'amora.live.bad2' = 1: HP ini pernah mati saat Beauty menyala, jadi Beauty tidak dicoba lagi otomatis (tidak ada putaran crash).
    Promise.all([storage.get('amora.live.bad2'), storage.get('amora.live.try2'), apkStamp()])
      .then(([bad, t, st]) => {
        // Kecantikan langsung memakai Tencent bila tersedia (satu panel, tanpa tab Efek Pro); gagal = otomatis Agora
        // App yang hanya ditutup sendiri (diusap dari daftar terbaru) tidak dianggap crash: tanda lama dihapus
        if ((bad === st || t === st) && recentRealCrash() === false) {
          storage.set('amora.live.bad2', '0').catch(() => {});
          storage.set('amora.live.try2', '0').catch(() => {});
          setUseGpu(true);
          return;
        }
        setUseGpu(bad !== st && t !== st);
        if (bad === st) {
          setNosBad(true);
        } else if (t === st) {
          storage.set('amora.live.bad2', st).catch(() => {});
          storage.set('amora.live.try2', '0').catch(() => {});
          setNosBad(true);
        }
      })
      .catch(() => {});
  }, []);
  // Kecantikan selalu memakai Agora (stabil di semua HP). Tencent hanya dipakai untuk Filter, dan hanya di HP yang belum pernah crash.
  const [nosBad, setNosBad] = useState(false);
  const nosEngine: BeautyEngine = 'tencent';
  // Tencent dimatikan di aplikasi. Efek Pro memakai Tencent Effect (butuh APK yang memuat modul + lisensi). Ubah ke false untuk mematikan.
  const PRO_ENABLED = true;
  const gpuAllowed = PRO_ENABLED && !nosBad && gpuSupported(nosEngine);
  // Saklar "Efek kecantikan": hanya menghidup/matikan efek. Mesin tetap sesuai admin, kamera tidak diganti.
  const [fxOn, setFxOn] = useState(true);
  const fxSaved = useRef<Beauty | null>(null);
  useEffect(() => {
    storage.get('amora.live.fx').then((v) => { if (v === '0') setFxOn(false); }).catch(() => {});
    applySavedMakeup(); // make-up Tencent tersimpan dipasang lagi
  }, []);
  const agoraHost = useAgoraHost(agoraWanted && camOk ? agoraAppId : null, gpuAllowed && useGpu ? nosEngine : 'agora');
  // LiveKit tidak punya kecantikan bawaan: efek selalu lewat Tencent bila HP/APK mendukung
  const lkHost = useLiveKitHost(
    lkWanted && camOk,
    gpuAllowed,
    !PRO_ENABLED ? 'dimatikan di app' : nosBad ? 'HP ini pernah mati saat efek menyala' : !gpuSupported(nosEngine) ? 'modul/lisensi Tencent tidak ada' : ''
  );
  // Satu antarmuka untuk dua penyedia: layar memakai `agora` apa pun penyedianya
  const agora = (lkWanted ? lkHost : agoraHost) as unknown as typeof agoraHost;
  const setGpuPref = (on: boolean) => {
    setUseGpu(on);
    storage.set('amora.live.gpu', on ? '1' : '0').catch(() => {});
  };
  const gpuMode = (on: boolean): boolean => {
    if (on === useGpu) return true;
    if (on && !gpuAllowed) {
      return false;
    }
    setGpuPref(on);
    return true;
  };
  // Beauty benar-benar gagal dimulai (ada alasan dari modul): diam-diam kembali ke Kecantikan biasa, tanpa menutup app.
  // Syarat gpuWhy terisi mencegah salah baca saat Beauty baru dipilih dan kamera belum dimulai ulang.
  useEffect(() => {
    if (useGpu && agora.ready && !agora.gpuActive && agora.gpuWhy) {
      if (/dimatikan sementara|app mati/i.test(agora.gpuWhy)) { apkStamp().then((st) => storage.set('amora.live.bad2', st)).catch(() => {}); setNosBad(true); }
      setGpuPref(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useGpu, agora.ready, agora.gpuActive, agora.gpuWhy]);
  // Tandai "sedang dicoba" selama Beauty menyala sampai stabil 4 detik; keluar layar dengan normal juga menghapus tandanya
  // (LiveKit memakai Tencent tanpa saklar Pro, jadi tanda yang sama juga dipasang di sana)
  const tencentTrying = gpuAllowed && (lkWanted ? lkHost.fxTrying : useGpu);
  useEffect(() => {
    if (!tencentTrying) {
      storage.set('amora.live.try2', '0').catch(() => {});
      return;
    }
    apkStamp().then((st) => storage.set('amora.live.try2', st)).catch(() => {});
    const t = agora.gpuActive ? setTimeout(() => storage.set('amora.live.try2', '0').catch(() => {}), 4000) : null;
    return () => {
      if (t) clearTimeout(t);
    };
  }, [tencentTrying, agora.gpuActive]);
  useEffect(() => () => { storage.set('amora.live.try2', '0').catch(() => {}); }, []); // keluar layar normal = bukan crash
  const setFx = (on: boolean) => {
    if (on === fxOn) return;
    setFxOn(on);
    storage.set('amora.live.fx', on ? '1' : '0').catch(() => {});
    agora.setFxEnabled(on);
    // Tencent: saklar hanya melewati efek, semua pengaturan & filter tetap tersimpan
    if (agora.gpuActive) return;
    if (!on) {
      fxSaved.current = agora.beauty;
      agora.setBeauty(NO_BEAUTY);
      try { agora.filterClear?.(); } catch { /* abaikan */ }
    } else if (fxSaved.current) {
      agora.setBeauty(fxSaved.current);
    }
  };
  // Saklar Kecantikan diteruskan ke mesin (juga saat nilai tersimpan dimuat)
  useEffect(() => { agora.setFxEnabled(fxOn); }, [fxOn, agora.setFxEnabled]);
  const useAgora = (agoraWanted || lkWanted) && agora.available;
  const room = useLiveRoom(nativeAvail ? cur?.id ?? null : null);

  // Pilihan kecantikan & resolusi diingat untuk siaran berikutnya
  // Tombol pintas kecantikan: mati/nyala, nyala memakai pilihan terakhir (awal: Natural)
  // LiveKit punya nilai awal & pilihan tersimpan sendiri (lebih ringan), Agora tetap seperti sebelumnya
  const startBeauty = lkWanted ? LIVEKIT_BEAUTY : NATURAL_BEAUTY;
  // .lk2: nilai bawaan LiveKit tanpa Cerah/Merona (pengaturan .lk lama membuat gambar berkabut putih)
  const prefsKey = lkWanted ? 'amora.live.prefs.lk2' : 'amora.live.prefs';
  const lastBeauty = useRef<Beauty | null>(null);
  const toggleBeauty = () => {
    const cur = agora.beauty;
    const next = hasBeauty(cur) ? NO_BEAUTY : lastBeauty.current ?? startBeauty;
    if (hasBeauty(cur)) lastBeauty.current = cur;
    agora.setBeauty(next);
    savePrefs({ beauty: next, res: agora.res });
  };
  const savePrefs = (p: { beauty: Beauty; res: ResolutionKey }) => storage.set(prefsKey, JSON.stringify(p)).catch(() => {});
  useEffect(() => {
    if (!useAgora || !agora.ready) return;
    storage
      .get(prefsKey)
      .then((raw) => {
        // Pertama kali (belum ada pilihan tersimpan): mulai dengan kecantikan Natural (LiveKit: nilai ringan)
        if (!raw) {
          agora.setBeauty(startBeauty);
          return;
        }
        const p = JSON.parse(raw) as { beauty?: Beauty; res?: ResolutionKey };
        if (p.res === 'hemat' || p.res === 'standar' || p.res === 'hd') agora.setResolution(p.res);
        if (p.beauty) agora.setBeauty({ ...NO_BEAUTY, ...p.beauty });
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useAgora, agora.ready]);

  useEffect(() => {
    if (!nativeAvail || Platform.OS !== 'android') return;
    PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO)
      .then(setMicOk)
      .catch(() => {});
  }, [nativeAvail]);

  // Saklar izin: menyalakan meminta izin; bila sudah ditolak permanen, buka pengaturan app (izin hanya bisa dicabut dari sana)
  const toggleCamera = async () => {
    if (perm?.granted) return Linking.openSettings();
    const r = await requestPerm();
    if (!r.granted && !r.canAskAgain) Linking.openSettings();
  };
  const toggleMic = async () => {
    if (micOk) return Linking.openSettings();
    const r = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
    setMicOk(r === PermissionsAndroid.RESULTS.GRANTED);
    if (r === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) Linking.openSettings();
  };

  useEffect(() => {
    const a = Keyboard.addListener('keyboardDidShow', () => setKbShown(true));
    const b = Keyboard.addListener('keyboardDidHide', () => setKbShown(false));
    return () => {
      a.remove();
      b.remove();
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const r = await api.get<{ current: LiveCurrent | null; provider?: 'mediamtx' | 'agora' | 'livekit'; agoraAppId?: string | null; beautyEngine?: BeautyEngine }>(`/api/live/mine${hasLiveKit() ? '?lk=1' : ''}`);
      setProvider(r.provider ?? 'mediamtx');
      setBeautyEngine('agora');
      setAgoraAppId(r.agoraAppId ?? null);
      setCur(r.current);
      if (r.current?.snapshotRequested) setSnapTick((n) => n + 1);
      if (r.current) timerBase.current = { at: Date.now(), elapsed: r.current.elapsedSeconds ?? 0, remaining: r.current.remainingSeconds ?? null };
      if (!r.current) setIngest(null);
    } catch {
      setCur((c) => (c === undefined ? null : c));
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 3000);
    const off = [
      onRealtime('live:started', load),
      onRealtime('pk:invite', load),
      onRealtime('pk:cancelled', load),
      onRealtime<{ name?: string }>('pk:declined', (e) => {
        load();
        Alert.alert('PK ditolak', `${e?.name ?? 'Host'} tidak menerima ajakan PK.`);
      }),
      onRealtime<{ reason?: string; note?: string | null }>('live:ended', (e) => {
        load();
        if (e?.reason === 'admin') Alert.alert('Siaran dihentikan admin', e.note ? e.note : 'Siaranmu dihentikan karena melanggar aturan. Hubungi admin bila ada pertanyaan.');
        if (e?.reason === 'limit') Alert.alert('Batas durasi siaran tercapai', 'Siaranmu dihentikan otomatis karena sudah mencapai batas durasi. Kamu bisa langsung mulai live lagi.');
      }),
    ];
    return () => {
      clearInterval(t);
      off.forEach((f) => f());
    };
  }, [load]);

  const start = async () => {
    if (!title.trim()) {
      setTitleToast(true);
      return;
    }
    setBusy(true);
    try {
      const r = await api.post<LiveIngest>('/api/live/start', { title: title.trim(), lk: hasLiveKit() });
      setIngest(r);
      if (r.provider === 'agora' && r.agora) agora.start(r.agora);
      else if (r.provider === 'livekit' && r.livekit) {
        if (!r.livekit.token) throw new Error('Token LiveKit tidak tersedia. Periksa LIVEKIT_API_KEY / LIVEKIT_API_SECRET di server.');
        lkHost.start(r.livekit as LiveKitJoin);
      }
      else if (hasNativePublisher && r.rtmpUrl) pub.start(`${r.rtmpUrl}/${r.streamKey}`);
      await load();
    } catch (e) {
      Alert.alert('Tidak bisa memulai live', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const stop = () =>
    Alert.alert('Akhiri live?', 'Penonton akan keluar dari siaranmu.', [
      { text: 'Batal', style: 'cancel' },
      {
        text: 'Akhiri',
        style: 'destructive',
        onPress: async () => {
          if (!cur) return;
          pub.stop();
          agora.stop();
          try {
            await api.post(`/api/live/${cur.id}/end`);
          } catch (e) {
            Alert.alert('Gagal', errorMessage(e));
          }
          setIngest(null);
          load();
        },
      },
    ]);

  // Bukti siaran & cek kehadiran: host sunyi + tanpa sentuhan N menit -> "Kamu masih di sana?"
  const endAbsent = async () => {
    if (!cur) return;
    pub.stop();
    agora.stop();
    try {
      await api.post(`/api/live/${cur.id}/end`, { reason: 'absent' });
    } catch {
      /* siaran akan berakhir sendiri lewat heartbeat */
    }
    setIngest(null);
    load();
    Alert.alert('Siaran diakhiri', 'Kamu tidak menjawab, jadi siaran diakhiri.');
  };
  const presence = useHostPresence({
    liveId: cur?.id ?? null,
    active: !!cur && useAgora && cur.status === 'live',
    minutes: cur?.presenceMinutes ?? 0,
    snapshot: agora.snapshot,
    silentMs: agora.silentMs,
    onAbsent: endAbsent,
    requestTick: snapTick,
  });

  const { width: winW } = useWindowDimensions();
  const pk = room.detail?.pk && room.detail.pk.status !== 'invited' && useAgora ? room.detail.pk : null;
  const pkL = pk ? pkLayout(winW, insets.top + 114) : null;
  useEffect(() => {
    if (pk) setPkSheet(false);
  }, [pk]);
  const stopPk = () =>
    Alert.alert('Akhiri PK?', 'Pemenang ditentukan dari skor saat ini.', [
      { text: 'Batal', style: 'cancel' },
      { text: 'Akhiri PK', style: 'destructive', onPress: () => pk && api.post(`/api/live/pk/${pk.id}/stop`).catch((e) => Alert.alert('Gagal', errorMessage(e))) },
    ]);

  const localOnly = ingest?.rtmpUrl ? /127\.0\.0\.1|localhost/.test(ingest.rtmpUrl) : false;

  // Latar kamera: pemancar native (bisa mulai siaran) atau pratinjau kamera biasa
  const cameraBg = useAgora ? (
    <agora.Preview />
  ) : NativeLive ? (
    <NativeLive.ExpoLiveStreamPublisherView
      ref={pub.ref}
      style={StyleSheet.absoluteFill}
      quality={NativeLive.VideoQuality.SD_480P}
      frontCamera={front}
      onStreamStateChanged={pub.handleStreamStateChanged}
      onConnectionFailed={pub.handleConnectionFailed}
      onConnectionSuccess={pub.handleConnectionSuccess}
      onDisconnect={pub.handleDisconnect}
      onBitrateUpdate={pub.handleBitrateUpdate}
    />
  ) : (
    <CameraView style={StyleSheet.absoluteFill} facing={front ? 'front' : 'back'} mirror={front} />
  );

  const confirmEnd = () => stop();

  // Android: tombol kembali saat sedang live menanyakan dulu
  useEffect(() => {
    if (!nativeAvail || !cur) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      confirmEnd();
      return true;
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur]);

  // Agora: host mengirim detak ke server selama tersambung, supaya status live/terputus akurat
  useEffect(() => {
    if (!useAgora || !cur || !agora.streaming) return;
    const beat = () => api.post(`/api/live/${cur.id}/heartbeat`).catch(() => {});
    beat();
    const t = setInterval(beat, 8000);
    return () => clearInterval(t);
  }, [useAgora, cur?.id, agora.streaming]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (cur?.status !== 'live') return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [cur?.status]);

  // Siaran berakhir (host, admin, atau terputus lama): hentikan pemancar
  useEffect(() => {
    if (nativeAvail && cur === null) {
      pub.stop();
      agora.stop();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur === null]);

  const liveKey = cur ? cur.id : cur === null ? 0 : -1;
  useEffect(() => {
    if (liveKey > 0) lastLiveId.current = liveKey;
    else if (liveKey === 0 && lastLiveId.current) {
      setSummaryId(lastLiveId.current);
      lastLiveId.current = null;
    }
  }, [liveKey]);

  if (summaryId) return <LiveSummary liveId={summaryId} onClose={() => setSummaryId(null)} />;

  // Siaran sedang berjalan dengan pemancar di dalam app: layar penuh dengan kendali dan obrolan
  if (nativeAvail && cur) {
    const connected = useAgora ? agora.streaming : pub.isStreaming;
    const reconnecting = useAgora ? agora.reconnecting || agora.connecting : pub.isReconnecting || pub.isConnecting;
    const badge = cur.status === 'live' && connected ? ['LIVE', '#EF4444'] : reconnecting ? ['MENYAMBUNG…', '#F59E0B'] : connected ? ['MENUNGGU SERVER', '#8B5CF6'] : ['TERPUTUS', '#F59E0B'];
    const passed = (Date.now() - timerBase.current.at) / 1000;
    const elapsed = Math.floor(timerBase.current.elapsed + passed);
    const remaining = timerBase.current.remaining === null ? null : Math.max(0, Math.floor(timerBase.current.remaining - passed));
    return (
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" enabled={false} onTouchStart={presence.touch}>
        {pkL ? <LinearGradient pointerEvents="none" colors={['#0B0716', '#120A22', '#0B0716']} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={StyleSheet.absoluteFill} /> : null}
      <View pointerEvents="none" style={pkL ? { position: 'absolute', overflow: 'hidden', ...pkL.vLeft } : StyleSheet.absoluteFill}>
          {camOk ? cameraBg : null}
        </View>
        {pkL && pk?.status === 'active' && (pk.right.livekit || pk.right.agora) ? (
          <View pointerEvents="none" style={{ position: 'absolute', overflow: 'hidden', ...pkL.vRight }}>
            {pk.right.livekit ? <LiveKitOpponentView join={pk.right.livekit} audio /> : pk.right.agora ? <AgoraOpponentView join={pk.right.agora} hostUid={pk.right.hostId} audio /> : null}
          </View>
        ) : null}
        {pkL && pk ? <PkOverlay pk={pk} width={winW} top={pkL.clip.top} onStop={stopPk} /> : null}
        <PkIncoming invites={cur?.pkInvites} onChanged={load} />
        <PkInviteSheet visible={pkSheet} onClose={() => setPkSheet(false)} invites={cur?.pkInvites} onChanged={load} />
        <Modal visible={presence.asking} transparent animationType="fade" onRequestClose={presence.answer}>
          <View style={s.modalBack}>
            <View style={s.modalCard}>
              <Text style={s.h}>Kamu masih di sana?</Text>
              <Text style={s.step}>Kami tidak mendengar suaramu dan layar tidak disentuh. Siaran diakhiri otomatis dalam {presence.left} detik.</Text>
              <GradientButton title="Saya masih di sini" onPress={presence.answer} />
            </View>
          </View>
        </Modal>
        <View style={[s.setupTop, { paddingTop: insets.top + 8, gap: 8 }]}>
          <View style={s.hostPill}>
            <Avatar uri={user?.avatarUrl} name={user?.displayName} size={30} />
            <View style={{ maxWidth: 130 }}>
              <Text style={s.hostName} numberOfLines={1}>
                {user?.displayName ?? ''}
              </Text>
              <Text style={[s.hostSub, !(cur.status === 'live' && connected) && { color: badge[1] === '#EF4444' ? '#fff' : '#FCD34D' }]} numberOfLines={1}>
                {cur.status === 'live' && connected ? cur.title || 'Live' : badge[0].charAt(0) + badge[0].slice(1).toLowerCase()}
              </Text>
            </View>
          </View>
          <View style={{ flex: 1 }} />
          <LiveViewers liveId={cur.id} count={room.viewers} list={room.viewerList} unit={room.viewerUnit} />
          <Pressable onPress={confirmEnd} style={s.closeBtn} hitSlop={10}>
            <Ionicons name="close" size={22} color="#fff" />
          </Pressable>
        </View>
        <LiveStatsRow stats={room.stats} top={insets.top + 64} left={14} />
        {room.detail?.challenges?.length ? <LiveChallengeList items={room.detail.challenges} top={insets.top + (cur.status === 'live' ? 110 : 78)} left={14} /> : null}
        {cur.status === 'live' ? (
          <View style={[s.timerRow, { top: insets.top + 82 }]} pointerEvents="none">
            <View style={s.timerPill}>
              <Ionicons name="time-outline" size={13} color="#fff" />
              <Text style={s.timerText}>{clock(elapsed)}</Text>
              {remaining !== null ? <Text style={[s.timerText, remaining <= 600 && { color: remaining <= 60 ? '#FCA5A5' : '#FCD34D' }]}>· sisa {clock(remaining)}</Text> : null}
            </View>
            {useAgora && connected && agora.netQuality >= 3 ? (
              <View style={[s.netPill, { backgroundColor: agora.netQuality >= 4 ? 'rgba(239,68,68,0.85)' : 'rgba(245,158,11,0.9)' }]}>
                <Ionicons name="cellular" size={13} color="#fff" />
                <Text style={s.timerText}>{agora.netQuality >= 4 ? 'Sinyal buruk, siaran bisa patah-patah' : 'Sinyal kurang bagus'}</Text>
              </View>
            ) : null}
          </View>
        ) : null}
        {!connected && cur.status === 'live' ? (
          <Text style={[s.hintCam, { top: insets.top + 114 }]}>Siaran lama masih berjalan di server. Tekan Akhiri lalu mulai lagi, atau tunggu 30 detik.</Text>
        ) : null}
        <LiveNotePill note={room.detail?.note} top={insets.top + 140} />
        {lkWanted && cur.status === 'live' && !pk ? <HostGuestSeat liveId={cur.id} bottom="40%" hidden={kbShown} /> : null}
        {useAgora && agora.beautyOk && !pk ? (
          <Pressable onPress={toggleBeauty} hitSlop={8} style={[s.beautyFab, { top: insets.top + 96 }]}>
            <Ionicons name="sparkles" size={20} color={hasBeauty(agora.beauty) ? '#F9A8D4' : '#fff'} />
          </Pressable>
        ) : null}
        {cur.status === 'live' && !pk ? <LiveWaHost liveId={cur.id} top={insets.top + 250} /> : null}
        <LuckyTicker liveId={cur.id} bottom={insets.bottom + 290} />
        <LiveChatPanel liveId={cur.id} chat={room.chat} bottomInset={kbShown ? 8 : insets.bottom + 8} kbListMax={pk ? 90 : undefined} listMax={pk ? 140 : undefined} onMore={() => setMenu(true)} onGift={() => setGiftList(true)} onGame={() => setGameList(true)} footer={<LuckySummaryHost liveId={cur.id} />} />
        <LiveJoinBanner events={room.joinQueue} onDone={room.doneJoin} bottom={insets.bottom + 300} />
        <GiftSheet visible={giftList} onClose={() => setGiftList(false)} asHost viewOnly />
        {gameList ? <GameList onClose={() => setGameList(false)} /> : null}
        <LiveHostMenu
          shareUrl={user ? `${getSiteUrl()}/share/live?id=${user.id}` : undefined}
          shareText={user ? `Nonton live ${user.displayName} di Amora 🔴 ${getSiteUrl()}/share/live?id=${user.id}` : undefined}
          visible={menu}
          onClose={() => setMenu(false)}
          bottomInset={insets.bottom}
          muted={muted}
          onToggleMute={() => {
            if (useAgora) agora.mute(!muted);
            else pub.toggleMute();
            setMuted((m) => !m);
          }}
          onFlip={() => {
            if (useAgora) agora.switchCamera();
            else pub.switchCamera();
            setFront((f) => !f);
          }}
          agoraTools={useAgora}
          mirror={agora.mirror}
          onMirror={agora.setMirror}
          onPk={useAgora && cur?.status === 'live' && !pk ? () => setPkSheet(true) : undefined}
          beauty={agora.beauty}
          beautyOk={agora.beautyOk}
          gpu={agora.gpuActive}
          gpuWanted={agora.gpuWanted}
          gpuEngine="tencent"
          gpuWhy={agora.gpuWhy}
          gpuStatus={agora.gpuStatus}
          filterList={agora.filterList}
          filterApply={agora.filterApply}
          filterClear={agora.filterClear}
          gpuAllowed={gpuAllowed && useGpu}
          filterOk={gpuAllowed}
          fxOn={fxOn}
          onFx={setFx}
          onGpuMode={gpuMode}
          onBeauty={(b) => {
            agora.setBeauty(b);
            savePrefs({ beauty: b, res: agora.res });
          }}
          res={agora.res}
          onRes={(r) => {
            agora.setResolution(r);
            savePrefs({ beauty: agora.beauty, res: r });
          }}
          ticket={cur.ticket ? { name: cur.ticket.name, price: cur.ticket.price } : null}
          onSetTicket={async (giftId) => {
            await api.put(`/api/live/${cur.id}/ticket`, { giftId });
            load();
          }}
          note={room.detail?.note?.text ?? null}
          onSetNote={async (t) => {
            await api.put(`/api/live/${cur.id}/note`, { text: t });
            room.reload();
          }}
          title={cur.title}
          onSaveTitle={async (t) => {
            await api.patch(`/api/live/${cur.id}`, { title: t });
            load();
          }}
        />
      </KeyboardAvoidingView>
    );
  }

  // Belum ada siaran: halaman persiapan dengan kamera langsung menyala
  if (cur === null) {
    return (
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: '#000' }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {camOk ? cameraBg : null}

        <View style={[s.setupTop, { paddingTop: insets.top + 8 }, preview && { display: 'none' }]}>
          <Pressable onPress={() => router.back()} hitSlop={12} style={s.setupBtn}>
            <Ionicons name="close" size={22} color="#fff" />
          </Pressable>
          <Pressable onPress={() => setPolicy(true)} style={s.policy}>
            <Text style={s.policyText}>Kebijakan Siaran Langsung</Text>
          </Pressable>
          <View style={s.setupBtn} />
        </View>

        {perm && !camOk ? (
          <View style={s.permBox}>
            <Text style={s.permText}>Izinkan akses untuk mulai live</Text>
            <View style={s.permRow}>
              <Ionicons name="videocam-outline" size={18} color="#fff" />
              <Text style={s.permLabel}>Kamera</Text>
              <Switch value={!!perm.granted} onValueChange={toggleCamera} trackColor={{ true: '#8B5CF6', false: '#555' }} thumbColor="#fff" />
            </View>
            {nativeAvail ? (
              <View style={s.permRow}>
                <Ionicons name="mic-outline" size={18} color="#fff" />
                <Text style={s.permLabel}>Mikrofon</Text>
                <Switch value={micOk} onValueChange={toggleMic} trackColor={{ true: '#8B5CF6', false: '#555' }} thumbColor="#fff" />
              </View>
            ) : null}
          </View>
        ) : null}

        <View style={[s.titleRow, preview && { display: 'none' }]}>
          <View style={s.cover}>
            {user?.avatarUrl ? <Image source={{ uri: user.avatarUrl }} style={StyleSheet.absoluteFill} contentFit="cover" /> : <View style={[StyleSheet.absoluteFill, { backgroundColor: '#7C3AED' }]} />}
          </View>
          <Pressable onPress={changeCover} disabled={coverBusy} hitSlop={8} style={s.coverEdit}>
            {coverBusy ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="pencil" size={12} color="#fff" />}
          </Pressable>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="Silakan masukkan judul untuk room live"
            placeholderTextColor="rgba(255,255,255,0.7)"
            style={s.titleInput}
            maxLength={60}
            multiline
          />
        </View>

        <Pressable onPress={() => setPreview(true)} style={[s.previewLink, (preview || !camOk) && { display: 'none' }]} hitSlop={10}>
          <Text style={s.previewText}>Pratinjau Live</Text>
          <Ionicons name="arrow-forward" size={16} color="#fff" />
        </Pressable>

        <View style={[s.setupBottom, { paddingBottom: insets.bottom + 18 }, preview && { display: 'none' }]}>
          <View style={s.tools}>
            <Pressable
              onPress={() => {
                // Agora: kamera dibalik lewat mesinnya (state `front` hanya untuk pratinjau non-Agora)
                if (useAgora) agora.switchCamera();
                else setFront((f) => !f);
              }}
              style={s.tool}
              hitSlop={12}
            >
              <Ionicons name="camera-reverse-outline" size={24} color="#fff" />
              <Text style={s.toolText}>Putar</Text>
            </Pressable>
            <Pressable onPress={() => setChallengeOpen(true)} style={s.tool} hitSlop={12}>
              <Ionicons name="gift-outline" size={24} color="#fff" />
              <Text style={s.toolText}>Hadiah</Text>
            </Pressable>
            {useAgora && agora.beautyOk ? (
              <Pressable onPress={() => setSetupMenu('beauty')} style={s.tool} hitSlop={12}>
                <Ionicons name="sparkles" size={24} color={hasBeauty(agora.beauty) ? '#F9A8D4' : '#fff'} />
                <Text style={[s.toolText, hasBeauty(agora.beauty) && { color: '#F9A8D4' }]}>Cantik</Text>
              </Pressable>
            ) : null}
            {useAgora ? (
              <Pressable onPress={() => setSetupMenu('res')} style={s.tool} hitSlop={12}>
                <Ionicons name="contrast-outline" size={24} color="#fff" />
                <Text style={s.toolText}>Resolusi</Text>
              </Pressable>
            ) : null}
          </View>
          <Pressable onPress={start} disabled={busy || !camOk} style={[s.go, (!camOk || busy) && { opacity: 0.6 }]}>
            <LinearGradient colors={['#FF5FC4', '#FF2D7E']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.goBg}>
              {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.goText}>Mulai Live</Text>}
            </LinearGradient>
          </Pressable>
        </View>

        {titleToast ? (
          <View pointerEvents="none" style={s.toast}>
            <Text style={s.toastText}>Please enter a live title</Text>
          </View>
        ) : null}
        <ChallengeEditor visible={challengeOpen} onClose={() => setChallengeOpen(false)} />
        {!preview ? (
          <LiveHostMenu
            previewOnly
            startView={setupMenu ?? undefined}
            visible={setupMenu !== null}
            onClose={() => setSetupMenu(null)}
            bottomInset={insets.bottom}
            muted={muted}
            onToggleMute={() => {}}
            onFlip={() => {}}
            agoraTools={useAgora}
          mirror={agora.mirror}
          onMirror={agora.setMirror}
            beauty={agora.beauty}
            beautyOk={agora.beautyOk}
            gpu={agora.gpuActive}
            gpuWanted={agora.gpuWanted}
            gpuEngine="tencent"
            gpuWhy={agora.gpuWhy}
            gpuStatus={agora.gpuStatus}
          filterList={agora.filterList}
          filterApply={agora.filterApply}
          filterClear={agora.filterClear}
            gpuAllowed={gpuAllowed && useGpu}
            filterOk={gpuAllowed}
            fxOn={fxOn}
            onFx={setFx}
            onGpuMode={gpuMode}
            onBeauty={(b) => {
              agora.setBeauty(b);
              savePrefs({ beauty: b, res: agora.res });
            }}
            res={agora.res}
            onRes={(r) => {
              agora.setResolution(r);
              savePrefs({ beauty: agora.beauty, res: r });
            }}
            title={title}
            onSaveTitle={async (t) => setTitle(t)}
            note={null}
            onSetNote={async () => {}}
            ticket={null}
            onSetTicket={async () => {}}
          />
        ) : null}

        {preview ? (
          <View style={StyleSheet.absoluteFill}>
            <View style={[s.pvTop, { paddingTop: insets.top + 8 }]}>
              <View style={s.pvHost}>
                {user?.avatarUrl ? <Image source={{ uri: user.avatarUrl }} style={s.pvAvatar} contentFit="cover" /> : <View style={[s.pvAvatar, { backgroundColor: '#7C3AED' }]} />}
                <View style={{ maxWidth: 150 }}>
                  <Text style={s.pvName} numberOfLines={1}>
                    {user?.displayName ?? ''}
                  </Text>
                  <Text style={s.pvSub} numberOfLines={1}>
                    {title.trim() || 'Live'}
                  </Text>
                </View>
              </View>
              <View style={{ flex: 1 }} />
              <Pressable onPress={start} disabled={busy || !camOk} style={[s.pvGo, (!camOk || busy) && { opacity: 0.6 }]}>
                {busy ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.pvGoText}>Mulai Live</Text>}
              </Pressable>
              <View style={s.pvViews}>
                <Ionicons name="eye" size={13} color="#fff" />
                <Text style={s.pvViewsText}>0</Text>
              </View>
              <Pressable onPress={() => setPreview(false)} hitSlop={10} style={s.setupBtn}>
                <Ionicons name="close" size={22} color="#fff" />
              </Pressable>
            </View>

            <View style={[s.pvBottom, { paddingBottom: insets.bottom + 12 }]}>
              <View style={s.pvNotice}>
                <Text style={s.pvNoticeText}>
                  <Text style={s.pvNoticeTag}>Pemberitahuan  </Text>
                  {LIVE_WELCOME}
                </Text>
              </View>
              {pvEmoji ? (
                <View style={s.pvEmojiRow}>
                  {['😀', '😂', '😍', '🥰', '😘', '👍', '🙏', '🔥', '🎉', '❤️'].map((e) => (
                    <Pressable key={e} onPress={() => setPvText((t) => t + e)} hitSlop={4}>
                      <Text style={s.pvEmoji}>{e}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
              <View style={s.pvComposer}>
                <TextInput style={s.pvInput} value={pvText} onChangeText={setPvText} placeholder="Katakan sesuatu…" placeholderTextColor="rgba(255,255,255,0.7)" maxLength={200} />
                <Pressable onPress={() => setPvEmoji((v) => !v)} hitSlop={10}>
                  <Ionicons name="happy-outline" size={22} color="#fff" />
                </Pressable>
                <Pressable onPress={() => setPvGift(true)} hitSlop={10}>
                  <Image source={require('../../../assets/gift-icon.webp')} style={{ width: 30, height: 30 }} contentFit="contain" />
                </Pressable>
                <Pressable onPress={() => setPvMenu(true)} hitSlop={10}>
                  <Ionicons name="ellipsis-horizontal" size={22} color="#fff" />
                </Pressable>
              </View>
            </View>
          </View>
        ) : null}

        {preview ? (
          <>
            <GiftSheet visible={pvGift} onClose={() => setPvGift(false)} asHost viewOnly />
            <LiveHostMenu
              previewOnly
              visible={pvMenu}
              onClose={() => setPvMenu(false)}
              bottomInset={insets.bottom}
              muted={muted}
              onToggleMute={() => {
                if (useAgora) agora.mute(!muted);
                setMuted((m) => !m);
              }}
              onFlip={() => {
                if (useAgora) agora.switchCamera();
                else setFront((f) => !f);
              }}
              agoraTools={useAgora}
          mirror={agora.mirror}
          onMirror={agora.setMirror}
              beauty={agora.beauty}
              beautyOk={agora.beautyOk}
              gpu={agora.gpuActive}
              gpuWanted={agora.gpuWanted}
              gpuEngine="tencent"
          gpuWhy={agora.gpuWhy}
              gpuStatus={agora.gpuStatus}
          filterList={agora.filterList}
          filterApply={agora.filterApply}
          filterClear={agora.filterClear}
              gpuAllowed={gpuAllowed && useGpu}
              filterOk={gpuAllowed}
              fxOn={fxOn}
              onFx={setFx}
              onGpuMode={gpuMode}
              onBeauty={(b) => {
                agora.setBeauty(b);
                savePrefs({ beauty: b, res: agora.res });
              }}
              res={agora.res}
              onRes={(r) => {
                agora.setResolution(r);
                savePrefs({ beauty: agora.beauty, res: r });
              }}
              title={title}
              onSaveTitle={async (t) => setTitle(t)}
              note={null}
              onSetNote={async () => {}}
              ticket={null}
              onSetTicket={async () => {}}
            />
          </>
        ) : null}

        <Modal visible={policy} transparent animationType="fade" onRequestClose={() => setPolicy(false)}>
          <Pressable style={s.modalBack} onPress={() => setPolicy(false)}>
            <View style={s.modalCard}>
              <Text style={s.h}>Kebijakan Siaran Langsung</Text>
              <Text style={s.step}>• Dilarang konten telanjang, pornografi, kekerasan, atau yang melanggar hukum.</Text>
              <Text style={s.step}>• Dilarang membagikan nomor HP, link, atau akun sosial media.</Text>
              <Text style={s.step}>• Admin dapat menghentikan siaran yang melanggar kapan saja, dan akun dapat ditangguhkan.</Text>
              <Text style={s.step}>• Hanya host yang sudah verifikasi wajah yang bisa live.</Text>
              <Text style={s.step}>• Demi keamanan, app dapat mengambil foto tangkapan layar siaranmu (atas permintaan admin atau saat kamu lama tidak bersuara dan tidak aktif). Foto hanya dilihat admin dan dihapus otomatis.</Text>
              <GradientButton title="Mengerti" onPress={() => setPolicy(false)} />
            </View>
          </Pressable>
        </Modal>
      </KeyboardAvoidingView>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScreenHeader title="Live" />
      {cur === undefined ? (
        <ActivityIndicator color={colors.primary} style={{ marginTop: 40 }} />
      ) : (
        <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: insets.bottom + 32 }} keyboardShouldPersistTaps="handled">
          {cur ? (
            <View style={s.status}>
              <View style={[s.badge, cur.status === 'live' ? (cur.disconnected ? s.badgeWarn : s.badgeLive) : s.badgeWait]}>
                <Text style={s.badgeText}>{cur.status === 'live' ? (cur.disconnected ? 'TERPUTUS' : 'LIVE') : 'MENUNGGU SIARAN'}</Text>
              </View>
              <Text style={s.statusTitle}>{cur.title || 'Live tanpa judul'}</Text>
              <View style={s.views}>
                <Ionicons name="eye" size={16} color={colors.textSub} />
                <Text style={s.viewsText}>{cur.viewers} penonton</Text>
              </View>
              {cur.status === 'waiting' ? <Text style={s.hint}>Mulai siaran dari aplikasi RTMP kamu. Live akan muncul di daftar begitu video masuk.</Text> : null}
              {cur.disconnected ? <Text style={[s.hint, { color: '#B45309' }]}>Siaran terputus. Sambungkan lagi dalam 30 detik, kalau tidak live berakhir otomatis.</Text> : null}
            </View>
          ) : (
            <View style={s.card}>
              <Text style={s.h}>Judul live (opsional)</Text>
              <TextInput value={title} onChangeText={setTitle} placeholder="Mis. Ngobrol santai malam ini" placeholderTextColor={colors.textDim} maxLength={60} style={s.input} />
              <GradientButton title="Mulai siaran" onPress={start} loading={busy} />
              <Text style={s.hint}>Hanya host yang sudah verifikasi wajah yang bisa live. Dilarang membagikan nomor HP, link, atau konten tidak pantas.</Text>
            </View>
          )}

          {cur ? (
            <View style={s.card}>
              <Text style={s.h}>Cara menyiarkan</Text>
              <Text style={s.step}>1. Buka aplikasi siaran RTMP, mis. Larix Broadcaster, Streamlabs, atau OBS.</Text>
              <Text style={s.step}>2. Isi alamat server dan kunci siaran di bawah.</Text>
              <Text style={s.step}>3. Tekan mulai siaran. Live akan tampil di Amora dalam beberapa detik.</Text>
              {ingest?.rtmpUrl && ingest.streamKey ? (
                <>
                  <CopyRow label="Alamat server (URL)" value={ingest.rtmpUrl} />
                  <CopyRow label="Kunci siaran (rahasia)" value={ingest.streamKey} secret />
                  {localOnly ? <Text style={[s.hint, { color: '#B45309' }]}>Alamat ini hanya bisa dipakai di perangkat server. Minta admin mengatur alamat RTMP publik (LIVE_RTMP_PUBLIC).</Text> : null}
                </>
              ) : (
                <>
                  <Text style={s.hint}>Kunci siaran hanya tampil sekali. Kalau hilang, buat kunci baru.</Text>
                  {cur.status === 'waiting' ? <GradientButton title="Buat kunci baru" onPress={start} loading={busy} /> : null}
                </>
              )}
              <Pressable onPress={stop} style={s.stop}>
                <Text style={s.stopText}>Akhiri live</Text>
              </Pressable>
            </View>
          ) : null}

          <Pressable onPress={() => router.push('/live')} style={s.link}>
            <Text style={s.linkText}>Lihat daftar live</Text>
          </Pressable>
        </ScrollView>
      )}
    </KeyboardAvoidingView>
  );
}

const SHADOW = { textShadowColor: 'rgba(0,0,0,0.6)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3 } as const;

const s = StyleSheet.create({
  liveBadge: { paddingHorizontal: 12, height: 26, borderRadius: 13, justifyContent: 'center' },
  liveBadgeText: { color: '#fff', fontWeight: '500', fontSize: 11 },
  timerRow: { position: 'absolute', left: 14, right: 14, flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  timerPill: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(0,0,0,0.4)', paddingHorizontal: 10, height: 26, borderRadius: 13 },
  timerText: { color: '#fff', fontSize: 11, fontWeight: '400' },
  netPill: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, height: 26, borderRadius: 13 },
  hostPill: { flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: 'rgba(0,0,0,0.4)', borderRadius: 22, paddingRight: 11, padding: 3 },
  hostName: { color: '#fff', fontWeight: '600', fontSize: 11 },
  hostSub: { color: 'rgba(255,255,255,0.8)', fontSize: 9, fontWeight: '400' },
  closeBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(0,0,0,0.4)', alignItems: 'center', justifyContent: 'center' },
  menuSheet: { backgroundColor: '#1A1230', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18 },
  menuRow: { flexDirection: 'row', gap: 10 },
  menuItem: { width: 86, alignItems: 'center', gap: 8 },
  menuIcon: { width: 56, height: 56, borderRadius: 28, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  menuLabel: { color: '#fff', fontSize: 11, fontWeight: '400', textAlign: 'center' },
  ctl: { width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' },
  endBtn: { backgroundColor: '#EF4444', borderRadius: 17, paddingHorizontal: 16, height: 34, alignItems: 'center', justifyContent: 'center' },
  endBtnText: { color: '#fff', fontWeight: '500', fontSize: 12 },
  hintCam: { position: 'absolute', left: 16, right: 16, color: '#fff', fontSize: 12, backgroundColor: 'rgba(0,0,0,0.5)', borderRadius: 12, padding: 10 },
  previewLink: { position: 'absolute', right: 22, top: '46%', flexDirection: 'row', alignItems: 'center', gap: 8 },
  previewText: { color: '#fff', fontSize: 13, fontWeight: '400', ...SHADOW },
  pvTop: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12 },
  pvHost: { flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: 'rgba(0,0,0,0.4)', borderRadius: 22, paddingRight: 11, padding: 3 },
  pvAvatar: { width: 30, height: 30, borderRadius: 15 },
  pvName: { color: '#fff', fontWeight: '600', fontSize: 11 },
  pvSub: { color: 'rgba(255,255,255,0.78)', fontSize: 9, fontWeight: '400' },
  pvGo: { backgroundColor: '#FF3D9A', borderRadius: 18, paddingHorizontal: 14, height: 32, alignItems: 'center', justifyContent: 'center' },
  pvGoText: { color: '#fff', fontWeight: '500', fontSize: 12 },
  pvViews: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(0,0,0,0.4)', paddingHorizontal: 9, height: 26, borderRadius: 13 },
  pvViewsText: { color: '#fff', fontWeight: '400', fontSize: 11 },
  pvBottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 12, gap: 10 },
  pvNotice: { alignSelf: 'flex-start', backgroundColor: 'rgba(16,64,32,0.85)', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8, maxWidth: '88%' },
  pvNoticeText: { color: '#fff', fontSize: 12, lineHeight: 17, fontWeight: '400' },
  pvNoticeTag: { color: '#86EFAC', fontWeight: '500' },
  pvComposer: { flexDirection: 'row', alignItems: 'center', gap: 16, backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 22, height: 42, paddingHorizontal: 16 },
  pvInput: { flex: 1, color: '#fff', fontSize: 13, fontWeight: '400', paddingVertical: 0 },
  pvEmojiRow: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8, marginBottom: 8 },
  pvEmoji: { fontSize: 22 },
  setupTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14 },
  setupBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  policy: { backgroundColor: '#8B5CF6', borderRadius: 16, paddingHorizontal: 14, height: 30, alignItems: 'center', justifyContent: 'center' },
  policyText: { color: '#fff', fontWeight: '400', fontSize: 12 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, marginTop: 22 },
  coverEdit: { position: 'absolute', left: 58, top: 56, width: 24, height: 24, borderRadius: 12, backgroundColor: '#8B5CF6', borderWidth: 2, borderColor: '#fff', alignItems: 'center', justifyContent: 'center', zIndex: 5 },
  toast: { position: 'absolute', alignSelf: 'center', bottom: 190, backgroundColor: 'rgba(60,60,60,0.92)', paddingHorizontal: 16, paddingVertical: 9, borderRadius: 10, zIndex: 50 },
  toastText: { color: '#fff', fontSize: 13 },
  cover: { width: 64, height: 64, borderRadius: 14, overflow: 'hidden', backgroundColor: '#222' },
  titleInput: { flex: 1, color: '#fff', fontSize: 13, fontWeight: '400', minHeight: 44, textAlignVertical: 'center', ...SHADOW },
  permBox: { position: 'absolute', alignSelf: 'center', top: '30%', width: 250, backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 16, paddingHorizontal: 16, paddingVertical: 12, gap: 6 },
  permText: { color: '#fff', fontSize: 12, fontWeight: '400', marginBottom: 2 },
  permRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  permLabel: { flex: 1, color: '#fff', fontSize: 13, fontWeight: '400' },
  setupBottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 22, gap: 26 },
  tools: { flexDirection: 'row', justifyContent: 'center', gap: 40 },
  tool: { alignItems: 'center', gap: 6 },
  beautyFab: { position: 'absolute', right: 14, width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', zIndex: 30 },
  toolText: { color: '#fff', fontSize: 11, fontWeight: '400', ...SHADOW },
  go: { borderRadius: 30, overflow: 'hidden' },
  goBg: { height: 46, alignItems: 'center', justifyContent: 'center' },
  goText: { color: '#fff', fontSize: 15, fontWeight: '500' },
  modalBack: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  modalCard: { width: '100%', maxWidth: 380, backgroundColor: colors.surface, borderRadius: radius.lg, padding: 20, gap: 12 },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: 16, gap: 12 },
  h: { fontSize: 14, fontWeight: '500', color: colors.text },
  input: { height: 48, borderRadius: 14, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 14, fontSize: 15, color: colors.text, backgroundColor: colors.bg },
  hint: { color: colors.textSub, fontSize: 12.5, lineHeight: 18 },
  step: { color: colors.text, fontSize: 14, lineHeight: 20 },
  status: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: 16, gap: 8, alignItems: 'flex-start' },
  badge: { paddingHorizontal: 12, height: 26, borderRadius: 13, justifyContent: 'center' },
  badgeLive: { backgroundColor: '#EF4444' },
  badgeWait: { backgroundColor: '#8B5CF6' },
  badgeWarn: { backgroundColor: '#F59E0B' },
  badgeText: { color: '#fff', fontWeight: '800', fontSize: 12 },
  statusTitle: { fontSize: 18, fontWeight: '800', color: colors.text },
  views: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  viewsText: { color: colors.textSub, fontWeight: '600' },
  copyBox: { backgroundColor: '#F6F1FA', borderRadius: radius.md, padding: 12, gap: 6 },
  copyLabel: { color: colors.textSub, fontSize: 12.5, fontWeight: '600' },
  copyRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  copyValue: { flex: 1, color: colors.text, fontSize: 14, fontWeight: '700' },
  copyBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, height: 32, borderRadius: radius.pill, backgroundColor: '#EDE3FF' },
  copyBtnText: { color: colors.primaryDark, fontWeight: '800', fontSize: 12.5 },
  stop: { height: 46, borderRadius: radius.pill, backgroundColor: '#FEE2E2', alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  stopText: { color: colors.danger, fontWeight: '800', fontSize: 15 },
  link: { alignItems: 'center', paddingVertical: 8 },
  linkText: { color: colors.primary, fontWeight: '700' },
});
