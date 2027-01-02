import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, NativeModules, Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import type { LocalAudioTrack, LocalVideoTrack, RemoteTrackPublication, Room, VideoTrack } from 'livekit-client';
import { storage } from '@/lib/storage';
import { NO_BEAUTY, RESOLUTIONS, type Beauty, type ResolutionKey } from '@/lib/agoraLive';
import { tencentBeauty } from '../../modules/tencent-beauty';

/**
 * Live lewat LiveKit (server sendiri) di Android. Modul native (WebRTC) hanya ada di APK baru, jadi semuanya dimuat
 * malas dan aman: pada APK lama lk() = null dan layar memakai jalur lain tanpa error (sama seperti agoraLib()).
 * Bentuk hook host dan komponen penonton sengaja dibuat sama dengan versi Agora supaya layar cukup memilih salah satu.
 */
export interface LiveKitJoin {
  url: string;
  room: string;
  identity: string;
  token: string | null;
}

type Client = typeof import('livekit-client');
type RN = typeof import('@livekit/react-native');
type Libs = { c: Client; rn: RN };

let libs: Libs | null | undefined;
export function lk(): Libs | null {
  if (libs !== undefined) return libs;
  libs = null;
  // Modul native @livekit/react-native-webrtc terdaftar sebagai LKRNWebRTCModule (APK lama tidak punya)
  if (Platform.OS !== 'android' || !NativeModules.LKRNWebRTCModule) return libs;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('@livekit/react-native') as RN;
    rn.registerGlobals();
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const c = require('livekit-client') as Client;
    libs = { c, rn };
  } catch {
    libs = null;
  }
  return libs;
}
export const hasLiveKit = () => !!lk();

/**
 * Bitrate per resolusi (kbps) dan frame rate. LiveKit server sendiri tidak dihitung per menit seperti Agora,
 * jadi pakai 24 fps supaya gerakan (mis. lambaian tangan) halus dan terasa sinkron; bitrate dinaikkan sebanding.
 */
const ENC: Record<ResolutionKey, { kbps: number }> = { hemat: { kbps: 650 }, standar: { kbps: 1000 }, hd: { kbps: 2000 } };
const FPS = 24;

/**
 * Penguat suara penonton: suara host lewat LiveKit di Android terdengar lebih pelan dari Agora
 * (Agora menaikkan gain sendiri). Gain 0-10 (1 = asli) diterapkan di track audio yang diterima.
 */
const REMOTE_GAIN = Platform.OS === 'android' ? 2.5 : 1.5;
function boostVolume(t: unknown) {
  try {
    (t as { setVolume?: (v: number) => void }).setVolume?.(REMOTE_GAIN);
  } catch {
    /* abaikan */
  }
}

let audioStarted = 0;
async function startAudio(l: Libs) {
  if (audioStarted++ > 0) return;
  try {
    await l.rn.AudioSession.configureAudio({ android: { audioTypeOptions: l.rn.AndroidAudioTypePresets.media } });
    await l.rn.AudioSession.startAudioSession();
  } catch {
    /* abaikan */
  }
}
function stopAudio(l: Libs) {
  audioStarted = Math.max(0, audioStarted - 1);
  if (audioStarted === 0) l.rn.AudioSession.stopAudioSession().catch(() => {});
}

/**
 * Kursi tamu suara: selama ada tamu, audio memakai mode komunikasi (seperti telepon) supaya peredam gema HP aktif
 * dan suara dari speaker tidak masuk lagi ke mikrofon. Kembali ke mode media saat kursi kosong.
 */
let voiceMode = false;
export async function lkVoiceMode(on: boolean) {
  const l = lk();
  if (!l || voiceMode === on) return;
  voiceMode = on;
  try {
    const P = l.rn.AndroidAudioTypePresets;
    await l.rn.AudioSession.configureAudio({ android: { audioTypeOptions: on ? P.communication : P.media } });
    if (audioStarted > 0) await l.rn.AudioSession.startAudioSession();
  } catch {
    /* abaikan */
  }
}

/** Kamera dan mikrofon host. */
async function makeTracks(l: Libs, k: ResolutionKey, front: boolean) {
  const r = RESOLUTIONS[k];
  const tracks = await l.c.createLocalTracks({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: { facingMode: front ? 'user' : 'environment', resolution: { width: r.height, height: r.width, frameRate: FPS } },
  });
  return {
    video: tracks.find((t) => t.kind === 'video') as LocalVideoTrack,
    audio: tracks.find((t) => t.kind === 'audio') as LocalAudioTrack,
  };
}

/** Pasang / lepas efek Tencent di track kamera LiveKit (track baru setelah ganti kamera/resolusi perlu dipasang lagi). */
function setTrackFx(v: LocalVideoTrack | null | undefined, on: boolean) {
  const m = tencentBeauty();
  const mst = v?.mediaStreamTrack as unknown as { _setVideoEffects?: (n: string[]) => void } | undefined;
  if (!mst?._setVideoEffects || !m?.lkEffectName) return;
  try {
    mst._setVideoEffects(on ? [m.lkEffectName()] : []);
  } catch {
    /* track sudah berhenti */
  }
}

/**
 * Pemancar host lewat LiveKit. enabled false = tidak dipakai (provider lain / izin kamera belum ada).
 * tencentAllowed = efek kecantikan Tencent boleh dipakai (APK memuat modul + lisensi, HP belum pernah crash):
 * frame kamera LiveKit diproses Tencent sebelum dikirim. Tanpa itu beautyOk false (tombol Cantik disembunyikan).
 */
export function useLiveKitHost(enabled: boolean, tencentAllowed = false, tencentWhy = '') {
  const available = enabled && hasLiveKit();
  const [ready, setReady] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [netQuality, setNetQuality] = useState(0);
  const [res, setResState] = useState<ResolutionKey>('standar');
  const [beauty, setBeautyState] = useState<Beauty>(NO_BEAUTY);
  const [video, setVideo] = useState<LocalVideoTrack | null>(null);
  // Naik setiap kamera ditangkap ulang (ganti resolusi/kamera) supaya pratinjau dipasang ulang, tidak membeku di gambar lama
  const [camGen, setCamGen] = useState(0);
  const [mirror, setMirrorState] = useState(true);
  const [fxActive, setFxActive] = useState(false);
  const [fxWhy, setFxWhy] = useState('');
  // true selama Tencent sedang dicoba / aktif (layar host memasang tanda pengaman crash dari sini)
  const [fxTrying, setFxTrying] = useState(false);
  const [fxStep, setFxStep] = useState('belum');
  const fxRef = useRef(false);
  const fxOnRef = useRef(true);
  const beautyRef = useRef<Beauty>(NO_BEAUTY);
  const tracks = useRef<{ video: LocalVideoTrack; audio: LocalAudioTrack } | null>(null);
  const room = useRef<Room | null>(null);
  const resRef = useRef<ResolutionKey>('standar');
  const frontRef = useRef(true);
  const mutedRef = useRef(false);
  const lastVoiceAt = useRef(Date.now());

  useEffect(() => {
    storage.get('amora.live.previewMirror').then((v) => setMirrorState(v === null || v === undefined ? true : v === '1')).catch(() => {});
  }, []);
  const setMirror = useCallback((on: boolean) => {
    setMirrorState(on);
    storage.set('amora.live.previewMirror', on ? '1' : '0').catch(() => {});
  }, []);

  // Siapkan kamera untuk pratinjau
  useEffect(() => {
    const l = lk();
    if (!available || !l) return;
    let cancelled = false;
    makeTracks(l, resRef.current, frontRef.current)
      .then((t) => {
        if (cancelled) {
          t.video.stop();
          t.audio.stop();
          return;
        }
        tracks.current = t;
        setVideo(t.video);
        setReady(true);
      })
      .catch(() => setReady(false));
    return () => {
      cancelled = true;
      const r = room.current;
      room.current = null;
      if (r) {
        r.disconnect().catch(() => {});
        stopAudio(l);
      }
      tracks.current?.video.stop();
      tracks.current?.audio.stop();
      tracks.current = null;
      setVideo(null);
      setReady(false);
      setStreaming(false);
    };
  }, [available]);

  const publishVideo = useCallback(async (r: Room, v: LocalVideoTrack) => {
    const l = lk();
    if (!l) return;
    const k = resRef.current;
    const low = RESOLUTIONS.hemat;
    await r.localParticipant.publishTrack(v, {
      source: l.c.Track.Source.Camera,
      simulcast: true,
      videoEncoding: { maxBitrate: ENC[k].kbps * 1000, maxFramerate: FPS },
      // Sinyal lemah: turunkan ketajaman dulu, jangan frame rate (gerakan tetap lancar)
      degradationPreference: 'maintain-framerate',
      // Lapisan kecil untuk penonton di HP lemah / saat animasi gift berat (seperti stream kecil Agora)
      videoSimulcastLayers: [new l.c.VideoPreset(Math.round(low.width * 0.75), Math.round(low.height * 0.75), 320_000, FPS)],
    });
  }, []);

  const start = useCallback(
    async (j: LiveKitJoin) => {
      const l = lk();
      const t = tracks.current;
      if (!l || !t || !j.token) return;
      if (room.current) await room.current.disconnect().catch(() => {});
      const r = new l.c.Room({ adaptiveStream: false, dynacast: true });
      room.current = r;
      const E = l.c.RoomEvent;
      const Q = l.c.ConnectionQuality;
      r.on(E.ConnectionStateChanged, (st) => {
        if (room.current !== r) return;
        const S = l.c.ConnectionState;
        if (st === S.Connected) {
          setStreaming(true);
          setConnecting(false);
          setReconnecting(false);
        } else if (st === S.Reconnecting || st === S.SignalReconnecting) {
          setReconnecting(true);
        } else if (st === S.Disconnected) {
          setStreaming(false);
          setConnecting(false);
        }
      });
      r.on(E.ConnectionQualityChanged, (q, p) => {
        if (room.current !== r || p.identity !== r.localParticipant.identity) return;
        // Sama dengan skala Agora: 1-2 bagus, 3 kurang, 4+ buruk
        setNetQuality(q === Q.Excellent ? 1 : q === Q.Good ? 2 : q === Q.Poor ? 4 : q === Q.Lost ? 6 : 0);
      });
      r.on(E.ActiveSpeakersChanged, (speakers) => {
        if (speakers.some((p) => p.identity === r.localParticipant.identity)) lastVoiceAt.current = Date.now();
      });
      lastVoiceAt.current = Date.now();
      setConnecting(true);
      try {
        await startAudio(l);
        // Kursi tamu suara: host mendengar suara tamu (hanya suara, tidak ada video lain di room host)
        const subAudio = (pub: RemoteTrackPublication) => {
          if (pub.kind === l.c.Track.Kind.Audio) pub.setSubscribed(true);
        };
        r.on(E.TrackPublished, (pub) => subAudio(pub));
        r.on(E.TrackSubscribed, (t) => {
          if (t.kind === l.c.Track.Kind.Audio) boostVolume(t);
        });
        await r.connect(j.url, j.token, { autoSubscribe: false });
        r.remoteParticipants.forEach((p) => p.trackPublications.forEach((pub) => subAudio(pub as RemoteTrackPublication)));
        await publishVideo(r, t.video);
        await r.localParticipant.publishTrack(t.audio, { source: l.c.Track.Source.Microphone });
        if (mutedRef.current) await t.audio.mute();
      } catch {
        if (room.current === r) {
          setConnecting(false);
          setStreaming(false);
        }
      }
    },
    [publishVideo]
  );

  const stop = useCallback(() => {
    const l = lk();
    const r = room.current;
    room.current = null;
    if (r) {
      r.disconnect().catch(() => {});
      if (l) stopAudio(l);
    }
    setStreaming(false);
    setConnecting(false);
    setReconnecting(false);
    setNetQuality(0);
  }, []);

  const switchCamera = useCallback(() => {
    const t = tracks.current;
    if (!t) return;
    frontRef.current = !frontRef.current;
    t.video
      .restartTrack({ facingMode: frontRef.current ? 'user' : 'environment', resolution: { width: RESOLUTIONS[resRef.current].height, height: RESOLUTIONS[resRef.current].width, frameRate: FPS } })
      .then(() => {
        setCamGen((g) => g + 1);
        if (fxRef.current) setTrackFx(t.video, true);
      })
      .catch(() => {});
  }, []);

  const mute = useCallback((m: boolean) => {
    mutedRef.current = m;
    const a = tracks.current?.audio;
    if (!a) return;
    (m ? a.mute() : a.unmute()).catch(() => {});
  }, []);

  // Ganti resolusi: kamera ditangkap ulang (track yang sama, penonton tidak terputus), lalu batas bitrate lapisan
  // tertinggi disesuaikan langsung di pengirim. Tidak dipublikasikan ulang: itu membuat video penonton berhenti.
  const setResolution = useCallback((k: ResolutionKey) => {
    resRef.current = k;
    setResState(k);
    const t = tracks.current;
    if (!t) return;
    const r = RESOLUTIONS[k];
    t.video
      .restartTrack({ facingMode: frontRef.current ? 'user' : 'environment', resolution: { width: r.height, height: r.width, frameRate: FPS } })
      .then(async () => {
        setCamGen((g) => g + 1);
        if (fxRef.current) setTrackFx(t.video, true);
        const sender = t.video.sender;
        if (!sender) return;
        const params = sender.getParameters();
        const enc = params.encodings || [];
        if (!enc.length) return;
        // Lapisan dengan bitrate terbesar = lapisan utama
        let top = 0;
        enc.forEach((e, i) => {
          if ((e.maxBitrate || 0) > (enc[top].maxBitrate || 0)) top = i;
        });
        enc[top].maxBitrate = ENC[k].kbps * 1000;
        await sender.setParameters(params);
      })
      .catch(() => {});
  }, []);

  // Efek kecantikan Tencent: dimulai setelah kamera siap; gagal = tetap siaran tanpa efek (gpuWhy berisi alasan)
  useEffect(() => {
    if (!ready) {
      setFxStep('menunggu kamera');
      return;
    }
    if (!tencentAllowed) {
      setFxStep('tidak diizinkan' + (tencentWhy ? ` (${tencentWhy})` : ''));
      return;
    }
    const m = tencentBeauty();
    if (!m) {
      setFxStep('modul Tencent tidak ada di APK');
      return;
    }
    if (!m.startLk) {
      setFxStep('APK belum memuat Tencent untuk LiveKit');
      return;
    }
    let avail = false;
    try {
      avail = m.isAvailable();
    } catch {
      avail = false;
    }
    if (!avail) {
      setFxStep('kunci lisensi Tencent tidak ada di APK');
      return;
    }
    // Tanda pengaman crash dipasang dulu (oleh layar host), baru Tencent dimulai sesaat kemudian
    setFxTrying(true);
    setFxStep('memulai');
    let started = false;
    const timer = setTimeout(() => {
      let err = '';
      try {
        err = m.startLk!() || '';
      } catch (e) {
        err = e instanceof Error ? e.message : 'gagal memulai';
      }
      if (err) {
        setFxWhy(err);
        setFxStep('gagal: ' + err);
        setFxTrying(false);
        return;
      }
      started = true;
      setFxStep('aktif');
      fxRef.current = true;
      setFxWhy('');
      setFxActive(true);
      const b = beautyRef.current;
      m.setBeauty(b.smooth, b.bright, b.red, b.lip ?? 0, b.thin ?? 0, b.eye ?? 0);
      m.setExtra(b.teeth ?? 0, b.circle ?? 0, b.nose ?? 0, b.chin ?? 0, b.jaw ?? 0, b.sharp);
      m.setExtBypass?.(!fxOnRef.current);
      setTrackFx(tracks.current?.video, true);
    }, 700);
    return () => {
      clearTimeout(timer);
      setFxTrying(false);
      if (!started) return;
      fxRef.current = false;
      setFxActive(false);
      setTrackFx(tracks.current?.video, false);
      try {
        m.stop();
      } catch {
        /* abaikan */
      }
    };
  }, [ready, tencentAllowed, tencentWhy]);

  const setBeauty = useCallback((b: Beauty) => {
    beautyRef.current = b;
    setBeautyState(b);
    if (!fxRef.current) return;
    const m = tencentBeauty();
    m?.setBeauty(b.smooth, b.bright, b.red, b.lip ?? 0, b.thin ?? 0, b.eye ?? 0);
    m?.setExtra(b.teeth ?? 0, b.circle ?? 0, b.nose ?? 0, b.chin ?? 0, b.jaw ?? 0, b.sharp);
  }, []);
  // Saklar "Efek kecantikan": hanya melewati Tencent, pengaturan & filter tetap tersimpan
  const setFxEnabled = useCallback((on: boolean) => {
    fxOnRef.current = on;
    if (fxRef.current) tencentBeauty()?.setExtBypass?.(!on);
  }, []);
  /** Foto bukti siaran belum didukung di jalur LiveKit: null = server memakai jalur tanpa foto. */
  const snapshot = useCallback((): Promise<string | null> => Promise.resolve(null), []);
  const silentMs = useCallback(() => Date.now() - lastVoiceAt.current, []);

  const Preview = useCallback(() => {
    const l = lk();
    if (!l || !video) return null;
    const V = l.rn.VideoView;
    return <V key={camGen} videoTrack={video as unknown as VideoTrack} style={StyleSheet.absoluteFill as object} objectFit="cover" mirror={mirror && frontRef.current} />;
  }, [video, mirror, camGen]);

  return {
    mirror,
    setMirror,
    setFxEnabled,
    available,
    ready,
    streaming,
    connecting,
    reconnecting,
    netQuality,
    start,
    stop,
    switchCamera,
    mute,
    snapshot,
    silentMs,
    Preview,
    res,
    setResolution,
    beauty,
    setBeauty,
    beautyOk: fxActive,
    gpuActive: fxActive,
    gpuWanted: tencentAllowed,
    gpuWhy: fxWhy,
    filterList: async () => (fxRef.current ? ((await tencentBeauty()?.filters?.()) ?? []) : []),
    filterApply: async (id: string) => (fxRef.current ? ((await tencentBeauty()?.applyFilter?.(id)) ?? 'Beauty belum aktif') : 'Beauty belum aktif'),
    filterClear: () => {
      if (fxRef.current) tencentBeauty()?.clearFilter?.();
    },
    fxTrying,
    gpuStatus: () => 'LiveKit: efek ' + fxStep + (tencentBeauty() ? '\n' + (tencentBeauty()?.status?.() ?? '') : '') + (fxWhy ? '\n' + fxWhy : ''),
  };
}

// ---------------------------------------------------------------------------
// Penonton
// ---------------------------------------------------------------------------

// Kualitas & suara penonton (dipanggil lewat holdLowQuality / setViewerMuted / setViewerSaveData di agoraLive)
let lowHolds = 0;
let saveData = false;
let hd = false;
let muted = false;
type Pubs = { video?: RemoteTrackPublication; audio?: RemoteTrackPublication; audios: RemoteTrackPublication[] };
let target: Pubs | null = null;
// Room penonton utama (untuk tamu kursi suara mengirim mikrofon)
let mainRoom: Room | null = null;
let guestMicWanted = false;

function applyQuality() {
  const l = lk();
  if (!l || !target?.video) return;
  try {
    target.video.setVideoQuality((lowHolds > 0 && !hd) || saveData ? l.c.VideoQuality.LOW : l.c.VideoQuality.HIGH);
  } catch {
    /* abaikan */
  }
}
function applyMute() {
  try {
    target?.audios.forEach((a) => a.setEnabled(!muted));
  } catch {
    /* abaikan */
  }
}
export function lkSetViewerMuted(on: boolean) {
  muted = on;
  applyMute();
}
export function lkSetViewerSaveData(on: boolean) {
  saveData = on;
  applyQuality();
}
export function lkSetViewerHd(on: boolean) {
  hd = on;
  applyQuality();
}
export function lkHoldLow(delta: 1 | -1) {
  lowHolds = Math.max(0, lowHolds + delta);
  applyQuality();
}

/** Identitas host di room penonton: satu-satunya peserta yang mengirim video. */
function hostIdentityOf(r: Room): string | null {
  for (const p of r.remoteParticipants.values()) {
    for (const pub of p.trackPublications.values()) if (pub.kind === 'video') return p.identity;
  }
  return null;
}

/**
 * Tamu kursi suara: nyalakan / matikan mikrofon di room penonton utama. Izin publish diberikan server saat host
 * menerima; kalau izin belum sampai, mikrofon dinyalakan begitu izin datang (ParticipantPermissionsChanged).
 */
export async function lkGuestMic(on: boolean): Promise<boolean> {
  guestMicWanted = on;
  const r = mainRoom;
  if (!r) return false;
  await lkVoiceMode(on);
  try {
    if (!on) {
      await r.localParticipant.setMicrophoneEnabled(false);
      const pub = r.localParticipant.getTrackPublication(lk()!.c.Track.Source.Microphone);
      if (pub?.track) await r.localParticipant.unpublishTrack(pub.track as LocalAudioTrack);
      return true;
    }
    if (!r.localParticipant.permissions?.canPublish) return false;
    await r.localParticipant.setMicrophoneEnabled(true, { echoCancellation: true, noiseSuppression: true, autoGainControl: true });
    return true;
  } catch {
    return false;
  }
}

/** Sambungan penonton ke room; video host lewat state. main = penonton utama (ikut pengaturan suara/kualitas). */
function useRemote(join: LiveKitJoin, opts: { audio: boolean; low: boolean; main: boolean }) {
  const [track, setTrack] = useState<VideoTrack | null>(null);
  // Keterangan untuk layar tunggu penonton (kenapa video belum tampil)
  const [status, setStatus] = useState('menyambung ke server live');
  const [renderKey, setRenderKey] = useState(0);
  const pubs = useRef<Pubs>({ audios: [] });
  const hostIdent = useRef<string | null>(null);
  const optsRef = useRef(opts);
  optsRef.current = opts;

  const applyOpts = useCallback(() => {
    const l = lk();
    if (!l) return;
    const o = optsRef.current;
    const p = pubs.current;
    try {
      p.video?.setSubscribed(true);
      p.audios.forEach((a) => a.setSubscribed(o.audio));
      if (o.main && !o.low) {
        target = p;
        applyQuality();
        applyMute();
      } else {
        if (target === p) target = null;
        p.video?.setVideoQuality(l.c.VideoQuality.LOW);
      }
    } catch {
      /* abaikan */
    }
  }, []);

  useEffect(() => {
    applyOpts();
  }, [opts.audio, opts.low, opts.main, applyOpts]);

  useEffect(() => {
    const l = lk();
    if (!l || !join.token) return;
    const r = new l.c.Room({ adaptiveStream: false, dynacast: false });
    const E = l.c.RoomEvent;
    let alive = true;
    const onPub = (pub: RemoteTrackPublication) => {
      if (pub.kind === l.c.Track.Kind.Video) {
        pubs.current.video = pub;
        if (alive) setStatus('menerima video host');
      }
      else if (pub.kind === l.c.Track.Kind.Audio) {
        // suara host dan tamu kursi suara: semuanya didengar
        if (!pubs.current.audio) pubs.current.audio = pub;
        if (!pubs.current.audios.includes(pub)) pubs.current.audios.push(pub);
      }
      applyOpts();
    };
    r.on(E.TrackPublished, (pub, p) => {
      if (pub.kind === l.c.Track.Kind.Video) hostIdent.current = p.identity;
      onPub(pub);
    });
    r.on(E.TrackSubscribed, (t, pub) => {
      if (!alive) return;
      if (t.kind === l.c.Track.Kind.Video) {
        pubs.current.video = pub;
        setTrack(t as VideoTrack);
        setRenderKey((k) => k + 1);
        applyOpts();
      } else if (t.kind === l.c.Track.Kind.Audio) {
        if (!pubs.current.audios.includes(pub)) pubs.current.audios.push(pub);
        boostVolume(t);
        applyOpts();
      }
    });
    r.on(E.TrackUnsubscribed, (t) => {
      if (alive && t.kind === l.c.Track.Kind.Video) setTrack(null);
    });
    r.on(E.TrackUnpublished, (pub) => {
      pubs.current.audios = pubs.current.audios.filter((a) => a !== pub);
      if (pubs.current.audio === pub) pubs.current.audio = pubs.current.audios[0];
    });
    if (optsRef.current.main && !optsRef.current.low) {
      mainRoom = r;
      // izin mikrofon dari server (host menerima / menyalakan lagi): nyalakan mikrofon tamu
      r.on(E.ParticipantPermissionsChanged, () => {
        if (guestMicWanted && mainRoom === r && r.localParticipant.permissions?.canPublish) r.localParticipant.setMicrophoneEnabled(true).catch(() => {});
      });
    }
    r.on(E.ParticipantDisconnected, (p) => {
      if (!alive) return;
      // tamu kursi suara keluar: suaranya dilepas, video host tetap
      if (hostIdent.current && p.identity !== hostIdent.current) return;
      setTrack(null);
      setStatus('host terputus dari server live');
    });
    r.on(E.Disconnected, () => {
      if (!alive) return;
      setTrack(null);
      setStatus('koneksi ke server live terputus');
    });
    startAudio(l)
      .catch(() => {})
      .then(() => r.connect(join.url, join.token as string, { autoSubscribe: false }))
      .then(() => {
        if (!alive) return;
        hostIdent.current = hostIdentityOf(r);
        r.remoteParticipants.forEach((p) => p.trackPublications.forEach((pub) => onPub(pub as RemoteTrackPublication)));
        if (!pubs.current.video) setStatus(r.remoteParticipants.size ? 'host tersambung, belum mengirim video' : 'tersambung, host belum ada di server live');
      })
      .catch((e: unknown) => {
        if (alive) setStatus('gagal tersambung: ' + (e instanceof Error ? e.message : String(e)).slice(0, 120));
      });
    // Kembali dari app lain / layar mati: buat ulang tampilan video supaya tidak beku
    const sub = AppState.addEventListener('change', (st) => st === 'active' && setRenderKey((k) => k + 1));
    return () => {
      alive = false;
      sub.remove();
      if (target === pubs.current) target = null;
      if (mainRoom === r) mainRoom = null;
      pubs.current = { audios: [] };
      r.disconnect().catch(() => {});
      stopAudio(l);
      setTrack(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [join.url, join.room, join.token]);
  return { track, renderKey, status };

}

/** Penonton: video host layar penuh. blur = pratinjau room tiket: kualitas rendah, tanpa suara, gambar buram. */
export function LiveKitRemoteView({ join, onVideo, onStatus, blur, pixel }: { join: LiveKitJoin; onVideo?: (on: boolean) => void; onStatus?: (s: string) => void; blur?: boolean; pixel?: number }) {
  const win = useWindowDimensions();
  const { track, renderKey, status } = useRemote(join, { audio: !blur, low: !!blur, main: true });
  useEffect(() => {
    onStatus?.(status);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);
  useEffect(() => {
    onVideo?.(!!track);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track]);
  const l = lk();
  if (!l || !track) return null;
  const V = l.rn.VideoView;
  // blur = room tiket (gelap); pixel = Host Misteri (suara tetap jelas, gambar makin jelas tiap tahap)
  const f = blur ? 90 : pixel && pixel > 1 ? pixel : 0;
  // lapisan warna di atas gambar buram: room tiket gelap pekat; Host Misteri ungu, makin tipis tiap tahap
  const tint = blur ? 'rgba(10,6,20,0.6)' : f >= 70 ? 'rgba(40,8,80,0.4)' : f >= 45 ? 'rgba(40,8,80,0.3)' : f >= 28 ? 'rgba(40,8,80,0.18)' : f >= 16 ? 'rgba(40,8,80,0.08)' : null;
  if (f) {
    const w = Math.ceil(win.width / f);
    const h = Math.ceil(win.height / f);
    return (
      <View style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]}>
        <View style={{ position: 'absolute', width: w, height: h, left: (win.width - w) / 2, top: (win.height - h) / 2, transform: [{ scale: f }] }}>
          <V key={`${renderKey}-${f}`} videoTrack={track} style={StyleSheet.absoluteFill as object} objectFit="cover" />
        </View>
        {tint ? <View style={[StyleSheet.absoluteFill, { backgroundColor: tint }]} /> : null}
      </View>
    );
  }
  return <V key={renderKey} videoTrack={track} style={StyleSheet.absoluteFill as object} objectFit="cover" />;
}

/** Battle PK: video host lawan (room kedua). Penonton ikut mendengar suara lawan; host tidak (supaya tidak bergema). */
export function LiveKitOpponentView({ join, audio }: { join: LiveKitJoin; audio: boolean }) {
  const { track, renderKey } = useRemote(join, { audio, low: true, main: false });
  const l = lk();
  if (!l || !track) return null;
  const V = l.rn.VideoView;
  return <V key={renderKey} videoTrack={track} style={StyleSheet.absoluteFill as object} objectFit="cover" />;
}
