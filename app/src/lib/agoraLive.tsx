import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import { tencentBeauty, type TencentBeautyNative } from '../../modules/tencent-beauty';
import { storage } from '@/lib/storage';

/**
 * Live lewat Agora (react-native-agora). Modul native baru ada di APK terbaru, jadi semuanya dimuat malas
 * dan aman: pada APK lama / web agoraLib() = null dan layar memakai jalur lain tanpa error.
 */
type AgoraLib = typeof import('react-native-agora');
type Engine = ReturnType<AgoraLib['createAgoraRtcEngine']>;

let lib: AgoraLib | null | undefined;
export function agoraLib(): AgoraLib | null {
  if (lib !== undefined) return lib;
  lib = null;
  if (Platform.OS === 'android') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      lib = require('react-native-agora') as AgoraLib;
    } catch {
      lib = null;
    }
  }
  return lib;
}
export const hasAgora = () => !!agoraLib();

/**
 * Tampilan video Agora. Dipakai TextureView (bukan SurfaceView) supaya piksel videonya ikut digambar di hierarki view:
 * efek gift bermode transparan (blend) baru bisa "tembus" ke video live bila video bukan SurfaceView
 * (SurfaceView dirender terpisah, jadi blend hanya melihat lubang hitam).
 */
function RenderView({ a, ...props }: { a: AgoraLib } & Record<string, unknown>) {
  const Cmp = (a.RtcTextureView ?? a.RtcSurfaceView) as unknown as React.ComponentType<Record<string, unknown>>;
  return <Cmp {...props} />;
}

/** Pilihan resolusi siaran. 360p dan 480p kelas SD Agora (<= 409.600 piksel); 720p kelas HD (tarif Agora lebih mahal). */
export const RESOLUTIONS = {
  hemat: { label: 'Hemat (360p)', note: 'Paling hemat kuota, gambar lebih lembut', width: 360, height: 640 },
  standar: { label: 'Standar (480p)', note: 'Seimbang, disarankan', width: 480, height: 848 },
  hd: { label: 'HD (720p)', note: 'Paling tajam, boros kuota & biaya Agora lebih besar', width: 720, height: 1280 },
} as const;
export type ResolutionKey = keyof typeof RESOLUTIONS;

/** Efek kecantikan 0..1 per bagian. */
export interface Beauty {
  smooth: number; // mulus
  bright: number; // cerah
  red: number; // merona
  sharp: number; // tajam (hanya Agora)
  // Efek bentuk wajah (Tencent)
  thin?: number; // wajah tirus
  eye?: number; // mata besar
  lip?: number; // lipstik
  // Khusus Tencent
  teeth?: number; // gigi putih
  circle?: number; // hilangkan lingkar mata
  nose?: number; // hidung kecil
  chin?: number; // dagu
  jaw?: number; // rahang
}
/** Mesin beauty: agora = bawaan Agora; tencent = kamera dipegang modul native, frame didorong ke Agora */
export type BeautyEngine = 'agora' | 'tencent';
export const NO_BEAUTY: Beauty = { smooth: 0, bright: 0, red: 0, sharp: 0, thin: 0, eye: 0, lip: 0, teeth: 0, circle: 0, nose: 0, chin: 0, jaw: 0 };
const EXTRA_KEYS = ['teeth', 'circle', 'nose', 'chin', 'jaw'] as const;

/** Paket kecantikan siap pakai. Nilai awal untuk host baru: Natural. */
export const BEAUTY_PRESETS: { key: string; label: string; icon: 'sparkles-outline' | 'leaf-outline' | 'sunny-outline' | 'diamond-outline' | 'water-outline'; values: Beauty }[] = [
  { key: 'natural', label: 'Natural', icon: 'leaf-outline', values: { smooth: 0.5, bright: 0.45, red: 0.1, sharp: 0.3 } },
  { key: 'cerah', label: 'Cerah', icon: 'sunny-outline', values: { smooth: 0.55, bright: 0.75, red: 0.15, sharp: 0.3 } },
  { key: 'glamor', label: 'Glamor', icon: 'diamond-outline', values: { smooth: 0.75, bright: 0.65, red: 0.3, sharp: 0.4 } },
  { key: 'mulus', label: 'Mulus', icon: 'water-outline', values: { smooth: 0.85, bright: 0.55, red: 0.2, sharp: 0.3 } },
  { key: 'porselen', label: 'Porselen', icon: 'sparkles-outline', values: { smooth: 0.8, bright: 0.7, red: 0.3, sharp: 0.35 } },
];
export const NATURAL_BEAUTY = BEAUTY_PRESETS[0].values;
/** Nilai awal siaran LiveKit (Tencent): ringan supaya gambar tetap jernih (Cerah/Merona Tencent memutihkan seluruh gambar) */
export const LIVEKIT_BEAUTY: Beauty = { ...NO_BEAUTY, smooth: 0.3, bright: 0, red: 0, sharp: 0.2 };
export const hasBeauty = (b: Beauty) => b.smooth > 0 || b.bright > 0 || b.red > 0 || b.sharp > 0 || (b.thin ?? 0) > 0 || (b.eye ?? 0) > 0 || (b.lip ?? 0) > 0 || EXTRA_KEYS.some((k) => (b[k] ?? 0) > 0);
export const sameBeauty = (a: Beauty, b: Beauty) =>
  a.smooth === b.smooth && a.bright === b.bright && a.red === b.red && a.sharp === b.sharp && (a.thin ?? 0) === (b.thin ?? 0) && (a.eye ?? 0) === (b.eye ?? 0) && (a.lip ?? 0) === (b.lip ?? 0) && EXTRA_KEYS.every((k) => (a[k] ?? 0) === (b[k] ?? 0));

export interface AgoraJoin {
  appId: string;
  channel: string;
  uid: number;
  token: string | null;
}

// Satu mesin untuk seluruh app; diinisialisasi ulang bila App ID berganti
let engine: Engine | null = null;
let engineAppId: string | null = null;

function getEngine(appId: string): Engine | null {
  const a = agoraLib();
  if (!a) return null;
  if (engine && engineAppId === appId) return engine;
  try {
    if (engine) engine.release();
  } catch {
    /* abaikan */
  }
  engine = a.createAgoraRtcEngine();
  engine.initialize({ appId, channelProfile: a.ChannelProfileType.ChannelProfileLiveBroadcasting });
  // Filter Tencent harus dimuat & didaftarkan PALING AWAL: setelah extension apa pun aktif (termasuk beauty Agora),
  // Agora tidak mau memuat extension lain lagi (enableExtension -> -3).
  try {
    if (extCapable('tencent')) {
      engine.loadExtensionProvider(EXT_LIB);
      engine.registerExtension(EXT_PROVIDER, EXT_FILTER, a.MediaSourceType.PrimaryCameraSource);
    }
  } catch {
    /* abaikan: Efek Pro akan dicoba lagi saat dinyalakan */
  }
  engine.enableAudio();
  engine.enableVideo();
  engineAppId = appId;
  return engine;
}

// Folder cache app (bisa ditulis tanpa modul file tambahan)
const SNAP_DIR = '/data/user/0/app.amora.chat/cache';

/**
 * Pemancar host. Resolusi 480x848 (<= 409.600 piksel) supaya masuk kelas SD yang lebih murah.
 * appId null = belum dipakai (provider lain / belum diketahui).
 */
/** true bila APK memuat modul Tencent dan HP menyatakan mampu menjalankannya */
export const gpuSupported = (engine: BeautyEngine = 'tencent'): boolean => {
  try {
    return !!extModule(engine)?.isAvailable();
  } catch {
    return false;
  }
};

/** Modul native untuk mesin beauty eksternal (null untuk agora / modul tidak ada di APK ini) */
const extModule = (engine: BeautyEngine) => (engine === 'tencent' ? tencentBeauty() : null);
const engineName = (_engine: BeautyEngine) => 'Tencent';
/** Mode filter Agora: kamera tetap dipegang Agora, Tencent memproses frame di dalam jalur video Agora (tanpa dorong frame) */
const extCapable = (engine: BeautyEngine) => engine === 'tencent' && typeof extModule(engine)?.startExt === 'function';
const EXT_LIB = 'amora_tencent';
const EXT_PROVIDER = 'AmoraTencent';
const EXT_FILTER = 'TencentBeauty';
function extEnable(e: Engine, a: AgoraLib, m: TencentBeautyNative, on: boolean): number {
  const [prov, name] = m.extNames?.() ?? [EXT_PROVIDER, EXT_FILTER];
  const src = a.MediaSourceType.PrimaryCameraSource;
  if (!on) return e.enableExtension(prov, name, false, src);
  try {
    e.loadExtensionProvider(EXT_LIB);
  } catch {
    /* abaikan: provider bisa juga sudah terdaftar dari library */
  }
  try {
    e.registerExtension(prov, name, src);
  } catch {
    /* abaikan */
  }
  let r = e.enableExtension(prov, name, true, src);
  if (r < 0) {
    m.extRegisterDirect?.();
    r = e.enableExtension(prov, name, true, src);
  }
  return r;
}

/** Video siaran selalu normal; pengaturan cermin hanya berlaku untuk preview host. */
function encoderConfig(a: any, k: ResolutionKey) {
  return {
    dimensions: { width: RESOLUTIONS[k].width, height: RESOLUTIONS[k].height },
    frameRate: 15,
    orientationMode: a.OrientationMode.OrientationModeFixedPortrait,
    mirrorMode: a.VideoMirrorModeType.VideoMirrorModeDisabled,
  };
}

export function useAgoraHost(appId: string | null, beautyEngine: BeautyEngine = 'agora') {
  const [gp, setGp] = useState(false); // true = kamera & beauty dipegang Tencent (frame didorong ke Agora)
  const [front, setFront] = useState(true);
  const gpRef = useRef(false);
  const extRef = useRef(false); // true = Tencent jalan sebagai filter Agora (kamera tetap milik Agora)
  const [extOn, setExtOn] = useState(false);
  const fxRef = useRef(true); // saklar Kecantikan: mati = Tencent dilewati (pengaturan tetap tersimpan)
  const extReadyRef = useRef(false); // filter Tencent sudah terpasang di Agora (tetap hidup saat pindah ke Kecantikan)
  const [gpWhy, setGpWhy] = useState(''); // alasan Tencent tidak jalan (untuk diagnosa di menu)
  const wantGp = beautyEngine !== 'agora' && !!extModule(beautyEngine)?.isAvailable();
  // Mesin yang SEKARANG menghasilkan video (bisa berbeda dari yang diminta sampai pergantian selesai)
  const activeRef = useRef<BeautyEngine>('agora');
  const targetRef = useRef<BeautyEngine>('agora');
  targetRef.current = wantGp ? beautyEngine : 'agora';
  // Mesin diminta tapi tidak bisa dipakai di APK ini: beri alasan supaya host tidak menunggu tanpa kabar
  const unavailableWhy =
    beautyEngine !== 'agora' && !wantGp
      ? !extModule(beautyEngine)
        ? 'modul ' + engineName(beautyEngine) + ' tidak ada di APK ini (pasang APK terbaru)'
        : 'modul ' + engineName(beautyEngine) + ' menyatakan tidak tersedia' + ' (kunci lisensi tidak ada di APK)'
      : '';
  const lastVoiceAt = useRef(Date.now());
  const snapWait = useRef<((p: string | null) => void) | null>(null);
  const [ready, setReady] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const handler = useRef<any>(null);
  const [netQuality, setNetQuality] = useState(0); // kualitas kirim: 0 belum tahu, 1-2 bagus, 3 kurang, 4+ buruk
  const [res, setResState] = useState<ResolutionKey>('standar');
  const resRef = useRef<ResolutionKey>('standar');
  const frontRef = useRef(true);
  const [beauty, setBeautyState] = useState<Beauty>(NO_BEAUTY);
  const [beautyOk, setBeautyOk] = useState(true); // false = HP / APK tidak mendukung efek kecantikan
  // Mirror hanya untuk preview host; video ke penonton selalu normal.
  const [mirror, setMirrorState] = useState(true);
  useEffect(() => {
    storage.get('amora.live.previewMirror')
      .then((v) => setMirrorState(v === null || v === undefined ? true : v === '1'))
      .catch(() => {});
  }, []);
  const setMirror = useCallback((on: boolean) => {
    setMirrorState(on);
    storage.set('amora.live.previewMirror', on ? '1' : '0').catch(() => {});
  }, []);
  const available = !!appId && hasAgora();

  // Siapkan mesin dan pratinjau kamera
  useEffect(() => {
    const a = agoraLib();
    if (!available || !a || !appId) return;
    const e = getEngine(appId);
    if (!e) return;
    try {
      e.setClientRole(a.ClientRoleType.ClientRoleBroadcaster);
      e.setVideoEncoderConfiguration(encoderConfig(a, res));
      try {
        // Stream kedua yang kecil, untuk penonton di HP lemah / saat animasi gift berat
        (e as any).enableDualStreamMode?.(true, { dimensions: { width: 270, height: 480 }, kBitrate: 260, framerate: 15 });
      } catch {
        /* abaikan */
      }
      let usedGp = false;
      let why = '';
      // Selalu mulai dari kamera Agora; pindah ke mesin beauty lewat jalur ganti-mesin di bawah (sama dengan ketukan manual,
      // yang terbukti aman). Memulai Tencent bersamaan dengan pembuatan mesin Agora membuat app crash saat dibuka ulang.
      const want = 'agora' as BeautyEngine;
      const g = extModule(want);
      if (want !== 'agora' && g) {
        // Kamera dipegang Tencent; Agora hanya menerima frame lewat sumber video eksternal
        try {
          const media = e.getMediaEngine();
          const r = media.setExternalVideoSource(true, false, a.ExternalVideoSourceType.VideoFrame);
          if (r < 0) {
            why = 'Agora menolak sumber video eksternal (kode ' + r + ')';
          } else {
            e.startPreview(a.VideoSourceType.VideoSourceCustom);
            const r0 = g.start(true, resRef.current === 'hd' ? 1280 : 960, resRef.current === 'hd' ? 720 : 540);
            usedGp = r0 === '' || r0 === true;
            if (!usedGp) {
              why = 'start gagal: ' + String(r0);
              media.setExternalVideoSource(false, false, a.ExternalVideoSourceType.VideoFrame);
            }
          }
        } catch (err) {
          usedGp = false;
          why = 'kesalahan: ' + (err instanceof Error ? err.message : String(err));
          try {
            e.getMediaEngine().setExternalVideoSource(false, false, a.ExternalVideoSourceType.VideoFrame);
          } catch {
            /* abaikan */
          }
        }
      }
      setGpWhy(why);
      gpRef.current = usedGp;
      activeRef.current = usedGp ? want : 'agora';
      setGp(usedGp);
      setFront(true);
      frontRef.current = true;
      if (!usedGp) e.startPreview();
      setReady(true);
    } catch {
      setReady(false);
    }
    return () => {
      try {
        if (extReadyRef.current) {
          const m = tencentBeauty();
          try {
            if (m) extEnable(e, a, m, false);
          } catch {
            /* abaikan */
          }
          m?.stop();
          extReadyRef.current = false;
          extRef.current = false;
          gpRef.current = false;
          activeRef.current = 'agora';
        } else if (gpRef.current) {
          extModule(activeRef.current)?.stop();
          e.getMediaEngine().setExternalVideoSource(false, false, a.ExternalVideoSourceType.VideoFrame);
          gpRef.current = false;
          activeRef.current = 'agora';
        }
        e.leaveChannel();
        e.stopPreview();
        if (handler.current) e.unregisterEventHandler(handler.current);
      } catch {
        /* abaikan */
      }
      setReady(false);
      setStreaming(false);
    };
    // Pergantian mesin beauty ditangani efek di bawah (tanpa keluar dari channel), jadi bukan dependensi di sini
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [available, appId]);

  // Ganti mesin beauty (Agora <-> Tencent), juga saat siaran berjalan: channel tidak diputus,
  // hanya sumber video yang dipindah. Ada jeda gambar sekitar 1 detik saat kamera berpindah pemilik.
  useEffect(() => {
    if (ready && unavailableWhy) setGpWhy(unavailableWhy);
  }, [ready, unavailableWhy]);
  const swapBusy = useRef(false);
  const lastTx = useRef(-1);
  const mounted = useRef(true);
  const [swapTick, setSwapTick] = useState(0);
  const beautyRef = useRef<Beauty>(NO_BEAUTY);
  const applyBeautyRef = useRef<(b: Beauty) => void>(() => {});
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!ready) return;
    const a = agoraLib();
    const e = engine;
    if (!a || !e) return;
    const to = targetRef.current;
    if (to === activeRef.current || swapBusy.current) return;
    swapBusy.current = true;
    setGpWhy('');
    const from = activeRef.current;
    const media = e.getMediaEngine();
    const VF = a.ExternalVideoSourceType.VideoFrame;
    const camFront = frontRef.current;
    const w = resRef.current === 'hd' ? 1280 : 960;
    const h = resRef.current === 'hd' ? 720 : 540;
    // Jalur filter Agora (baru): tidak memindah kamera, hanya menyalakan/mematikan filter di jalur video Agora
    if ((from === 'agora' && extCapable(to)) || (to === 'agora' && extRef.current)) {
      const camPublish = () => {
        try {
          e.updateChannelMediaOptions({ publishCameraTrack: true, publishCustomVideoTrack: false });
        } catch {
          /* belum join: diterapkan saat join */
        }
      };
      try {
        if (to === 'agora') {
          // Tencent tidak dimatikan, hanya dilewati: kembali ke Efek Pro jadi instan
          extModule(from)?.setExtBypass?.(true);
          extRef.current = false;
          setExtOn(false);
          gpRef.current = false;
          activeRef.current = 'agora';
          setGp(false);
        } else if (extReadyRef.current) {
          extModule(to)?.setExtBypass?.(!fxRef.current);
          extRef.current = true;
          setExtOn(true);
          camPublish();
          gpRef.current = true;
          activeRef.current = to;
          setGp(true);
        } else {
          const m = extModule(to)!;
          const r0 = m.startExt!();
          if (r0 !== '') {
            setGpWhy('start gagal: ' + r0);
          } else {
            const r = extEnable(e, a, m, true);
            if (r < 0) {
              m.stop();
              setGpWhy('Agora menolak filter Efek Pro (kode ' + r + ')');
            } else {
              m.setExtBypass?.(!fxRef.current);
              extReadyRef.current = true;
              extRef.current = true;
              setExtOn(true);
              camPublish();
              gpRef.current = true;
              activeRef.current = to;
              setGp(true);
            }
          }
        }
      } catch (err) {
        setGpWhy('kesalahan: ' + (err instanceof Error ? err.message : String(err)));
      } finally {
        swapBusy.current = false;
        try {
          applyBeautyRef.current(beautyRef.current);
        } catch {
          /* abaikan */
        }
        setSwapTick((t) => t + 1);
      }
      return;
    }
    const publish = (cam: boolean) => {
      try {
        extModule(activeRef.current === 'agora' ? targetRef.current : activeRef.current)?.pause?.(1500);
        e.updateChannelMediaOptions({ publishCameraTrack: cam, publishCustomVideoTrack: !cam });
      } catch {
        /* belum join channel: pengaturan diterapkan saat join */
      }
    };
    const toAgora = (why: string) => {
      try {
        media.setExternalVideoSource(false, false, VF);
        e.startPreview();
        if (!camFront) e.switchCamera();
      } catch {
        /* abaikan */
      }
      publish(true);
      gpRef.current = false;
      activeRef.current = 'agora';
      setGp(false);
      setGpWhy(why);
    };
    // 1) lepas sumber video lama dan kamera
    try {
      if (from === 'agora') {
        publish(false);
        e.stopPreview();
      } else {
        extModule(from)?.stop();
      }
    } catch {
      /* abaikan */
    }
    // 2) beri waktu kamera dilepas, lalu pasang sumber baru
    setTimeout(() => {
      if (!mounted.current) {
        swapBusy.current = false;
        return;
      }
      try {
        if (to === 'agora') {
          toAgora('');
          return;
        }
        const m = extModule(to);
        if (!m || !m.isAvailable()) {
          toAgora('modul ' + engineName(to) + ' tidak ada / tanpa lisensi di APK ini');
          return;
        }
        const r = media.setExternalVideoSource(true, false, VF);
        if (r < 0) {
          toAgora('Agora menolak sumber video eksternal (kode ' + r + ')');
          return;
        }
        e.startPreview(a.VideoSourceType.VideoSourceCustom);
        const r0 = m.start(camFront, w, h);
        if (!(r0 === '' || r0 === true)) {
          toAgora('start gagal: ' + String(r0));
          return;
        }
        publish(false);
        gpRef.current = true;
        activeRef.current = to;
        setGp(true);
        setGpWhy('');
      } catch (err) {
        toAgora('kesalahan: ' + (err instanceof Error ? err.message : String(err)));
      } finally {
        swapBusy.current = false;
        // Terapkan lagi pilihan beauty ke mesin yang baru, lalu cek bila pilihan berubah lagi selama pergantian
        try {
          applyBeautyRef.current(beautyRef.current);
        } catch {
          /* abaikan */
        }
        setSwapTick((t) => t + 1);
      }
    }, 450);
  }, [ready, wantGp, beautyEngine, swapTick]);

  // Ganti resolusi (berlaku langsung, juga saat siaran berjalan)
  const setResolution = useCallback((k: ResolutionKey) => {
    const a = agoraLib();
    const wasHd = resRef.current === 'hd';
    resRef.current = k;
    setResState(k);
    // Tencent: ukuran tangkapan kamera mengikuti resolusi (720p butuh kamera 1280x720), jadi kamera dimulai ulang
    if (gpRef.current && !extRef.current && wasHd !== (k === 'hd')) {
      try {
        const g = extModule(activeRef.current);
        g?.stop();
        g?.start(frontRef.current, k === 'hd' ? 1280 : 960, k === 'hd' ? 720 : 540);
      } catch {
        /* abaikan */
      }
    }
    try {
      engine?.setVideoEncoderConfiguration(encoderConfig(a, k));
    } catch {
      /* abaikan */
    }
  }, []);

  // Efek kecantikan: semua 0 = dimatikan. Hasil < 0 = tidak didukung (APK lama / HP kurang kuat).
  const setBeauty = useCallback((b: Beauty) => {
    const a = agoraLib();
    beautyRef.current = b;
    setBeautyState(b);
    if (gpRef.current) {
      // Mesin eksternal: Tencent tidak punya "tajam"; Tencent punya (lewat setExtra)
      const m = extModule(activeRef.current);
      m?.setBeauty(b.smooth, b.bright, b.red, b.lip ?? 0, b.thin ?? 0, b.eye ?? 0);
      if (activeRef.current === 'tencent') (m as TencentBeautyNative | null)?.setExtra(b.teeth ?? 0, b.circle ?? 0, b.nose ?? 0, b.chin ?? 0, b.jaw ?? 0, b.sharp);
      setBeautyOk(true);
      return;
    }
    if (!a || !engine) return;
    try {
      const on = b.smooth + b.bright + b.red + b.sharp > 0;
      // Kurva halus: efek mulai terasa sejak geseran kecil, lalu naik lembut (tidak kasar di ujung).
      const curve = (x: number) => (x <= 0 ? 0 : Math.min(1, 0.12 + 0.88 * Math.pow(x, 0.85)));
      // Kulit yang dihaluskan banyak kehilangan detail mata/bibir: tambahkan sedikit ketajaman otomatis agar wajah tetap hidup.
      const sharp = Math.min(1, Math.max(b.sharp, b.smooth * 0.3));
      const r = engine.setBeautyEffectOptions(on, {
        // Kontras rendah = cahaya kulit lembut dan natural (tanpa wajah terlihat pucat/kasar)
        lighteningContrastLevel: a.LighteningContrastLevel.LighteningContrastLow,
        lighteningLevel: curve(b.bright),
        smoothnessLevel: curve(b.smooth),
        rednessLevel: curve(b.red) * 0.85,
        sharpnessLevel: sharp,
      });
      setBeautyOk(!on || r >= 0);
    } catch {
      setBeautyOk(false);
    }
  }, []);
  applyBeautyRef.current = setBeauty;

  const start = useCallback(
    (j: AgoraJoin) => {
      const a = agoraLib();
      const e = a && getEngine(j.appId);
      if (!a || !e) return;
      if (handler.current) e.unregisterEventHandler(handler.current);
      // Koneksi tambahan (channel lawan saat PK) ikut memicu event yang sama; hanya channel utama yang menentukan status siaran
      const isMain = (c?: { channelId?: string }) => !c?.channelId || c.channelId === j.channel;
      handler.current = {
        onJoinChannelSuccess: (c?: { channelId?: string }) => {
          if (!isMain(c)) return;
          setConnecting(false);
          setReconnecting(false);
          setStreaming(true);
        },
        // uid 0 = kualitas sambungan host sendiri (kirim)
        onNetworkQuality: (c: { channelId?: string }, uid: number, tx: number) => {
          if (isMain(c) && uid === 0) {
            if (tx !== lastTx.current) extModule(activeRef.current)?.pause?.(800);
            lastTx.current = tx;
            setNetQuality(tx);
          }
        },
        // Volume suara host sendiri (uid 0): dipakai untuk mendeteksi host yang sunyi
        onAudioVolumeIndication: (_c: unknown, speakers: { uid?: number; volume?: number }[], _n: number, total: number) => {
          const mine = (speakers || []).find((x) => x.uid === 0);
          if ((mine?.volume ?? total ?? 0) > 20) lastVoiceAt.current = Date.now();
        },
        onSnapshotTaken: (_c: unknown, _uid: number, filePath: string, _w: number, _h: number, err: number) => {
          const done = snapWait.current;
          snapWait.current = null;
          done?.(err === 0 ? filePath : null);
        },
        onConnectionStateChanged: (c: { channelId?: string }, state: number) => {
          if (!isMain(c)) return;
          extModule(activeRef.current === 'agora' ? targetRef.current : activeRef.current)?.pause?.(1500);
          if (state === a.ConnectionStateType.ConnectionStateConnected) {
            setStreaming(true);
            setReconnecting(false);
          } else if (state === a.ConnectionStateType.ConnectionStateReconnecting) {
            setReconnecting(true);
          } else if (state === a.ConnectionStateType.ConnectionStateFailed || state === a.ConnectionStateType.ConnectionStateDisconnected) {
            setStreaming(false);
          }
        },
      };
      e.registerEventHandler(handler.current);
      lastVoiceAt.current = Date.now();
      try {
        e.enableAudioVolumeIndication(1000, 3, true);
      } catch {
        /* abaikan */
      }
      setConnecting(true);
      e.joinChannel(j.token ?? '', j.channel, j.uid, {
        channelProfile: a.ChannelProfileType.ChannelProfileLiveBroadcasting,
        clientRoleType: a.ClientRoleType.ClientRoleBroadcaster,
        // Mode filter Tencent: kamera Agora yang dikirim (sudah diproses filter), bukan track kustom
        publishCameraTrack: !gpRef.current || extRef.current,
        publishCustomVideoTrack: gpRef.current && !extRef.current,
        publishMicrophoneTrack: true,
        autoSubscribeAudio: false,
        autoSubscribeVideo: false,
      });
    },
    []
  );

  const stop = useCallback(() => {
    try {
      engine?.leaveChannel();
    } catch {
      /* abaikan */
    }
    setStreaming(false);
    setConnecting(false);
    setReconnecting(false);
    setNetQuality(0);
  }, []);

  const switchCamera = useCallback(() => {
    try {
      if (gpRef.current && !extRef.current) {
        extModule(activeRef.current)?.switchCamera();
        setFront((f) => {
          frontRef.current = !f;
          return !f;
        });
        return;
      }
      engine?.switchCamera();
    } catch {
      /* abaikan */
    }
  }, []);

  const mute = useCallback((muted: boolean) => {
    try {
      engine?.muteLocalAudioStream(muted);
    } catch {
      /* abaikan */
    }
  }, []);

  /** Ambil foto dari video yang sedang disiarkan. Hasil: path file lokal, atau null bila gagal. */
  const snapshot = useCallback((): Promise<string | null> => {
    const e = engine;
    if (!e) return Promise.resolve(null);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        snapWait.current = null;
        resolve(null);
      }, 8000);
      snapWait.current = (p) => {
        clearTimeout(timer);
        resolve(p);
      };
      try {
        e.takeSnapshot(0, `${SNAP_DIR}/snap_${Date.now()}.jpg`);
      } catch {
        clearTimeout(timer);
        snapWait.current = null;
        resolve(null);
      }
    });
  }, []);

  /** Sudah berapa ms host tidak bersuara (suara terdengar terakhir kali). */
  const silentMs = useCallback(() => Date.now() - lastVoiceAt.current, []);

  /** Pratinjau kamera sendiri (layar penuh) */
  const Preview = useCallback(() => {
    const a = agoraLib();
    if (!a || !ready) return null;
    // Mode filter Agora: kamera tetap milik Agora, jadi pratinjau = kamera biasa (sudah berisi hasil beauty)
    if (gp && !extOn) {
      return (
        <RenderView
          a={a}
          style={StyleSheet.absoluteFill}
          canvas={{ uid: 0, sourceType: a.VideoSourceType.VideoSourceCustom, renderMode: a.RenderModeType.RenderModeHidden, mirrorMode: mirror ? a.VideoMirrorModeType.VideoMirrorModeEnabled : a.VideoMirrorModeType.VideoMirrorModeDisabled }}
        />
      );
    }
    return <RenderView a={a} style={StyleSheet.absoluteFill} canvas={{ uid: 0, renderMode: a.RenderModeType.RenderModeHidden, mirrorMode: mirror ? a.VideoMirrorModeType.VideoMirrorModeEnabled : a.VideoMirrorModeType.VideoMirrorModeDisabled }} />;
  }, [ready, gp, extOn, mirror]);

  const setFxEnabled = useCallback((on: boolean) => {
    fxRef.current = on;
    if (extReadyRef.current && extRef.current) tencentBeauty()?.setExtBypass?.(!on);
  }, []);

  return { mirror, setMirror, setFxEnabled, available, ready, streaming, connecting, reconnecting, netQuality, start, stop, switchCamera, mute, snapshot, silentMs, Preview, res, setResolution, beauty, setBeauty, beautyOk, gpuActive: gp, gpuWanted: beautyEngine !== 'agora', gpuWhy: gpWhy, filterList: async () => extModule(activeRef.current)?.filters?.() ?? [],
    filterApply: async (id: string) => (await extModule(activeRef.current)?.applyFilter?.(id)) ?? 'Beauty belum aktif',
    filterClear: () => extModule(activeRef.current)?.clearFilter?.(),
    gpuStatus: () =>
      'minta=' + beautyEngine + ' aktif=' + activeRef.current + ' modul=' + (extModule(beautyEngine) ? 'ada' : 'TIDAK ADA') + ' tersedia=' + (extModule(beautyEngine)?.isAvailable?.() ? 'ya' : 'tidak') + (gpWhy ? '\nalasan: ' + gpWhy : '') +
      (tencentBeauty() ? '\n' + (tencentBeauty()?.status?.() ?? '') : '') };
}

// Penonton: saat animasi gift MP4 diputar, ambil video host kualitas rendah (stream kecil) supaya HP berspek rendah tidak
// harus mendekode dua video sekaligus. Kembali ke kualitas normal setelah animasi selesai.
let viewerTarget: { appId: string; uid: number } | null = null;
let lowHolds = 0;
let viewerSaveData = false; // pilihan penonton: selalu kualitas rendah
let viewerMuted = false; // pilihan penonton: suara dibisukan
let viewerHd = false; // pilihan penonton: selalu kualitas tertinggi (abaikan stream kecil saat animasi gift)

function applyViewerQuality() {
  const a = agoraLib();
  if (!a || !viewerTarget) return;
  try {
    const e = getEngine(viewerTarget.appId);
    const T = (a as any).VideoStreamType;
    (e as any)?.setRemoteVideoStreamType?.(viewerTarget.uid, (lowHolds > 0 && !viewerHd) || viewerSaveData ? (T?.VideoStreamLow ?? 1) : (T?.VideoStreamHigh ?? 0));
  } catch {
    /* abaikan */
  }
}

function applyViewerMute() {
  if (!viewerTarget) return;
  try {
    const e = getEngine(viewerTarget.appId);
    (e as any)?.adjustPlaybackSignalVolume?.(viewerMuted ? 0 : 100);
  } catch {
    /* abaikan */
  }
}

/** Pengaturan penonton yang sama untuk jalur LiveKit (dimuat malas, hindari impor melingkar). */
function lkViewer(): typeof import('./livekitLive') | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('./livekitLive') as typeof import('./livekitLive');
  } catch {
    return null;
  }
}

/** Menu ruang live: bisukan / nyalakan suara siaran. */
export function setViewerMuted(on: boolean) {
  viewerMuted = on;
  applyViewerMute();
  lkViewer()?.lkSetViewerMuted(on);
}

/** Menu ruang live: hemat data = video host kualitas rendah. */
export function setViewerSaveData(on: boolean) {
  viewerSaveData = on;
  applyViewerQuality();
  lkViewer()?.lkSetViewerSaveData(on);
}

/** Menu ruang live: HD = selalu video host kualitas tertinggi, juga saat animasi gift / PK. */
export function setViewerHd(on: boolean) {
  viewerHd = on;
  applyViewerQuality();
  lkViewer()?.lkSetViewerHd(on);
}

/** Minta stream kecil selama dipakai; panggil fungsi yang dikembalikan untuk melepas. */
export function holdLowQuality(): () => void {
  lowHolds++;
  applyViewerQuality();
  lkViewer()?.lkHoldLow(1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    lowHolds = Math.max(0, lowHolds - 1);
    applyViewerQuality();
    lkViewer()?.lkHoldLow(-1);
  };
}

/** Penonton: masuk channel sebagai audience dan menampilkan video host. */
/** blur = pratinjau room tiket yang belum dibayar: aliran kecil, tanpa suara, gambar dibuat buram. */
export function AgoraRemoteView({ join, hostUid, onVideo, blur, pixel }: { join: AgoraJoin; hostUid: number; onVideo?: (on: boolean) => void; blur?: boolean; pixel?: number }) {
  const [remote, setRemote] = useState<number | null>(null);
  const win = useWindowDimensions();
  const [renderKey, setRenderKey] = useState(0);
  const a = agoraLib();

  // Kembali dari app lain / layar mati: permukaan video bisa beku (gambar berhenti). Buat ulang tampilan dan
  // minta ulang aliran video host supaya siaran langsung jalan lagi.
  useEffect(() => {
    if (remote == null) return;
    const sub = AppState.addEventListener('change', (st) => {
      if (st !== 'active') return;
      try {
        const e = getEngine(join.appId);
        (e as any)?.muteRemoteVideoStream?.(remote, true);
        setTimeout(() => {
          try {
            (e as any)?.muteRemoteVideoStream?.(remote, false);
            applyViewerQuality();
          } catch {
            /* abaikan */
          }
          setRenderKey((k) => k + 1);
        }, 120);
      } catch {
        /* abaikan */
      }
    });
    return () => sub.remove();
  }, [remote, join.appId]);

  // Pratinjau terkunci -> terbuka (atau sebaliknya) tanpa keluar-masuk channel: cukup ganti kualitas & suara
  const blurRef = useRef(!!blur);
  useEffect(() => {
    blurRef.current = !!blur;
    if (remote == null) return;
    const e = getEngine(join.appId);
    try {
      if (blur) {
        (e as any)?.setRemoteVideoStreamType?.(remote, (a as any)?.VideoStreamType?.VideoStreamLow ?? 1);
        (e as any)?.muteRemoteAudioStream?.(remote, true);
      } else {
        (e as any)?.muteRemoteAudioStream?.(remote, false);
        viewerTarget = { appId: join.appId, uid: remote };
        applyViewerQuality();
        applyViewerMute();
      }
    } catch {
      /* abaikan */
    }
    setRenderKey((k) => k + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blur]);

  useEffect(() => {
    onVideo?.(remote != null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remote]);

  useEffect(() => {
    if (!a) return;
    const e = getEngine(join.appId);
    if (!e) return;
    const h = {
      onUserJoined: (_c: unknown, uid: number) => {
        if (uid !== hostUid) return;
        if (blurRef.current) {
          // Pratinjau: cukup aliran kecil tanpa suara
          try {
            (e as any)?.setRemoteVideoStreamType?.(uid, (a as any).VideoStreamType?.VideoStreamLow ?? 1);
            (e as any)?.muteRemoteAudioStream?.(uid, true);
          } catch {
            /* abaikan */
          }
        } else {
          viewerTarget = { appId: join.appId, uid };
          applyViewerQuality();
          applyViewerMute();
        }
        setRemote(uid);
        // Selalu buat ulang tampilan video saat host (kembali) terlihat, supaya tidak tertinggal layar gelap
        setRenderKey((k) => k + 1);
      },
      onUserOffline: (_c: unknown, uid: number) => {
        if (uid !== hostUid) return;
        viewerTarget = null;
        setRemote(null);
      },
    };
    e.registerEventHandler(h);
    e.setClientRole(a.ClientRoleType.ClientRoleAudience, { audienceLatencyLevel: a.AudienceLatencyLevelType.AudienceLatencyLevelLowLatency });
    e.joinChannel(join.token ?? '', join.channel, join.uid, {
      channelProfile: a.ChannelProfileType.ChannelProfileLiveBroadcasting,
      clientRoleType: a.ClientRoleType.ClientRoleAudience,
      audienceLatencyLevel: a.AudienceLatencyLevelType.AudienceLatencyLevelLowLatency,
      autoSubscribeAudio: !blurRef.current,
      autoSubscribeVideo: true,
      publishCameraTrack: false,
      publishMicrophoneTrack: false,
    });
    return () => {
      try {
        viewerTarget = null;
        e.unregisterEventHandler(h);
        e.leaveChannel();
      } catch {
        /* abaikan */
      }
      setRemote(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [join.appId, join.channel, join.uid, join.token, hostUid]);

  if (!a || remote == null) return null;
  // Buram: video digambar sangat kecil lalu diperbesar (TextureView menghaluskan piksel).
  // blur = room tiket (ditambah lapisan gelap); pixel = Host Misteri (makin jelas tiap tahap, suara tetap jelas)
  const f = blur ? 90 : pixel && pixel > 1 ? pixel : 0;
  // lapisan warna di atas gambar buram: room tiket gelap pekat; Host Misteri ungu, makin tipis tiap tahap
  const tint = blur ? 'rgba(10,6,20,0.6)' : f >= 70 ? 'rgba(40,8,80,0.4)' : f >= 45 ? 'rgba(40,8,80,0.3)' : f >= 28 ? 'rgba(40,8,80,0.18)' : f >= 16 ? 'rgba(40,8,80,0.08)' : null;
  if (f) {
    const w = Math.ceil(win.width / f);
    const h = Math.ceil(win.height / f);
    return (
      <View style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]}>
        <View style={{ position: 'absolute', width: w, height: h, left: (win.width - w) / 2, top: (win.height - h) / 2, transform: [{ scale: f }] }}>
          <RenderView key={`${renderKey}-${f}`} a={a} style={StyleSheet.absoluteFill} canvas={{ uid: remote, renderMode: a.RenderModeType.RenderModeHidden }} />
        </View>
        {tint ? <View style={[StyleSheet.absoluteFill, { backgroundColor: tint }]} /> : null}
      </View>
    );
  }
  return <RenderView key={renderKey} a={a} style={StyleSheet.absoluteFill} canvas={{ uid: remote, renderMode: a.RenderModeType.RenderModeHidden }} />;
}

/**
 * Battle PK: menonton video host lawan di channel kedua (koneksi tambahan, tanpa memutus channel utama).
 * Dipakai penonton dan host. Penonton ikut mendengar suara lawan; host tidak (supaya tidak bergema di mikrofon).
 */
export function AgoraOpponentView({ join, hostUid, audio }: { join: AgoraJoin; hostUid: number; audio: boolean }) {
  const [remote, setRemote] = useState<number | null>(null);
  const a = agoraLib();

  useEffect(() => {
    if (!a) return;
    const base = getEngine(join.appId);
    if (!base) return;
    // Di runtime mesin ini juga punya metode Ex (koneksi tambahan); tipenya hanya ada di IRtcEngineEx
    const e = base as typeof base & { joinChannelEx: (t: string, c: { channelId: string; localUid: number }, o: object) => number; leaveChannelEx: (c: { channelId: string; localUid: number }) => number };
    const conn = { channelId: join.channel, localUid: join.uid };
    const h = {
      onUserJoined: (c: { channelId?: string }, uid: number) => {
        if (c?.channelId !== join.channel || uid !== hostUid) return;
        setRemote(uid);
        // PK: layar dibagi dua, cukup aliran kecil lawan supaya HP tidak berat mendekode dua video besar
        try {
          (e as any).setRemoteVideoStreamTypeEx?.(uid, (a as any).VideoStreamType?.VideoStreamLow ?? 1, conn);
        } catch {
          /* abaikan */
        }
        // Pastikan suara lawan tidak dibisukan dan volumenya penuh (koneksi tambahan tidak otomatis ikut pengaturan utama)
        if (audio) {
          try {
            (e as any).muteRemoteAudioStreamEx?.(uid, false, conn);
            (e as any).adjustUserPlaybackSignalVolumeEx?.(uid, 100, conn);
          } catch {
            /* abaikan */
          }
        }
      },
      onUserOffline: (c: { channelId?: string }, uid: number) => c?.channelId === join.channel && uid === hostUid && setRemote(null),
    };
    e.registerEventHandler(h);
    try {
      e.joinChannelEx(join.token ?? '', conn, {
        channelProfile: a.ChannelProfileType.ChannelProfileLiveBroadcasting,
        clientRoleType: a.ClientRoleType.ClientRoleAudience,
        audienceLatencyLevel: a.AudienceLatencyLevelType.AudienceLatencyLevelLowLatency,
        autoSubscribeAudio: audio,
        autoSubscribeVideo: true,
        enableAudioRecordingOrPlayout: true,
        publishCameraTrack: false,
        publishMicrophoneTrack: false,
      });
    } catch {
      /* abaikan: sisi lawan tetap kosong */
    }
    return () => {
      try {
        e.unregisterEventHandler(h);
        e.leaveChannelEx(conn);
      } catch {
        /* abaikan */
      }
      setRemote(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [join.appId, join.channel, join.uid, join.token, hostUid, audio]);

  if (!a || remote == null) return null;
  return <RenderView a={a} style={StyleSheet.absoluteFill} canvas={{ uid: remote, renderMode: a.RenderModeType.RenderModeHidden }} connection={{ channelId: join.channel, localUid: join.uid }} />;
}
