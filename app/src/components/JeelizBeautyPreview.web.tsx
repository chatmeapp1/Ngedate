import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

declare global {
  interface Window {
    JEELIZFACEFILTER?: {
      init: (options: Record<string, unknown>) => void;
      destroy: () => void;
    };
  }
}

type BeautyEffect = 'original' | 'natural' | 'bright' | 'tokyo';
type FaceSticker = 'none' | 'black_mask' | 'butterfly' | 'fantasy' | 'glasses' | 'cat_ears' | 'cat_mask' | 'crown' | 'hearts';
type FaceFrameCrop = { sourceWidth: number; sourceHeight: number; cropX: number; cropY: number; cropWidth: number; cropHeight: number };
type Props = {
  onReady?: (stream: MediaStream) => void;
  onError?: (message: string) => void;
  effect?: BeautyEffect;
  beautyEnabled?: boolean;
  sticker?: FaceSticker;
  inputVideo: HTMLVideoElement;
};

const SCRIPT_URL = '/jeeliz/jeelizFaceFilter.js';
const MODEL_PATH = `${window.location.origin}/jeeliz/neuralNets/`;

function loadJeeliz(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('Beauty hanya tersedia di browser.'));
  if (window.JEELIZFACEFILTER) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-amora-jeeliz]');
    const script = existing ?? document.createElement('script');
    const fail = () => reject(new Error('Jeeliz gagal dimuat. Periksa koneksi internet.'));
    script.addEventListener('load', () => window.JEELIZFACEFILTER ? resolve() : fail(), { once: true });
    script.addEventListener('error', fail, { once: true });
    if (!existing) {
      script.src = SCRIPT_URL;
      script.async = true;
      script.dataset.amoraJeeliz = '1';
      document.head.appendChild(script);
    }
  });
}

export function JeelizBeautyPreview({ onReady, onError, effect = 'natural', beautyEnabled = true, sticker = 'none', inputVideo }: Props) {
  const settingsRef = useRef({ effect, beautyEnabled, sticker });
  settingsRef.current = { effect, beautyEnabled, sticker };
  const onReadyRef = useRef(onReady);
  const onErrorRef = useRef(onError);
  onReadyRef.current = onReady;
  onErrorRef.current = onError;
  const mountRef = useRef<any>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [status, setStatus] = useState('Menyiapkan kamera Beauty…');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let stopped = false;
    let output: HTMLCanvasElement | null = null;
    let hidden: HTMLCanvasElement | null = null;
    let baseCanvas: HTMLCanvasElement | null = null;
    let makeupCanvas: HTMLCanvasElement | null = null;
    let baseCtx: CanvasRenderingContext2D | null = null;
    let makeupCtx: CanvasRenderingContext2D | null = null;
    let outputCtx: CanvasRenderingContext2D | null = null;
    let cameraVideo: HTMLVideoElement | null = null;
    let raf = 0;
    let trackerTimer = 0;
    let trackerReady = false;
    let streamPublished = false;
    let resizeObserver: ResizeObserver | null = null;
    const stickerImage = new Image();
    stickerImage.src = '/stickers/amora-sticker-pack.svg';

    const cleanup = () => {
      if (raf) cancelAnimationFrame(raf);
      if (trackerTimer) window.clearTimeout(trackerTimer);
      resizeObserver?.disconnect();
      try { window.JEELIZFACEFILTER?.destroy(); } catch { /* already stopped */ }
      streamRef.current?.getTracks().forEach(track => track.stop());
      streamRef.current = null;
      // Never pause, detach, or remove Agora's own video element.
      if (cameraVideo && cameraVideo !== inputVideo) { cameraVideo.pause(); cameraVideo.srcObject = null; cameraVideo.remove(); }
      cameraVideo = null;

      if (output) output.remove();
      if (baseCanvas) baseCanvas.remove();
      if (makeupCanvas) makeupCanvas.remove();
      if (hidden) hidden.remove();
    };

    const start = async () => {
      try {
        if (!window.isSecureContext) throw new Error('Kamera Beauty membutuhkan HTTPS.');
        const mount = mountRef.current ? document.getElementById('amora-jeeliz-preview') : null;
        if (!mount) throw new Error('Area pratinjau Beauty tidak ditemukan.');
        await loadJeeliz();
        if (stopped) return;

        if (!inputVideo || inputVideo.readyState < 2) {
          throw new Error('Kamera Agora belum siap untuk diproses Beauty.');
        }

        // Diagnose WebGL capability before Jeeliz starts so a black preview
        // reports the actual missing browser capability instead of timing out.
        const probe = document.createElement('canvas');
        const gl = (probe.getContext('webgl2') || probe.getContext('webgl') || probe.getContext('experimental-webgl')) as WebGLRenderingContext | WebGL2RenderingContext | null;
        if (!gl) throw new Error('WebGL tidak tersedia di browser ini. Aktifkan akselerasi hardware atau gunakan Chrome terbaru.');
        const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
        if (!isWebGL2 && !gl.getExtension('OES_texture_float') && !gl.getExtension('OES_texture_half_float')) {
          throw new Error('WebGL aktif, tetapi ekstensi tekstur yang dibutuhkan Jeeliz tidak didukung perangkat ini.');
        }
        gl.getExtension('WEBGL_lose_context')?.loseContext();

        // Load the model from Amora's own origin. This avoids mobile-network
        // DNS/CDN/CORS failures against appstatic.jeeliz.com.
        const modelUrl = MODEL_PATH + 'NN_DEFAULT.json';
        let modelResponse: Response;
        try {
          modelResponse = await fetch(modelUrl, { method: 'GET', cache: 'force-cache' });
        } catch (error) {
          throw new Error('Model Beauty lokal gagal diakses: ' + (error instanceof Error ? error.message : String(error)));
        }
        if (!modelResponse.ok) {
          throw new Error('Model Beauty lokal tidak ditemukan (HTTP ' + modelResponse.status + '). Pastikan folder app/public/jeeliz ikut terbit saat export web.');
        }
        await modelResponse.body?.cancel();
        if (stopped) return;

        hidden = document.createElement('canvas');
        hidden.id = 'amora-jeeliz-tracker';
        hidden.width = 640;
        hidden.height = 480;
        hidden.style.position = 'absolute';
        hidden.style.inset = '0';
        hidden.style.width = '100%';
        hidden.style.height = '100%';
        hidden.style.opacity = '0.01';
        hidden.style.pointerEvents = 'none';
        mount.appendChild(hidden);

        output = document.createElement('canvas');
        output.width = 640;
        output.height = 480;
        output.style.position = 'absolute';
        output.style.inset = '0';
        output.style.width = '100%';
        output.style.height = '100%';
        output.style.objectFit = 'cover';
        output.style.display = 'block';
        mount.appendChild(output);

        baseCanvas = document.createElement('canvas');
        baseCanvas.width = output.width;
        baseCanvas.height = output.height;
        makeupCanvas = document.createElement('canvas');
        makeupCanvas.width = output.width;
        makeupCanvas.height = output.height;
        baseCtx = baseCanvas.getContext('2d', { alpha: false });
        makeupCtx = makeupCanvas.getContext('2d', { alpha: true });
        if (!baseCtx || !makeupCtx) throw new Error('Browser tidak mendukung Canvas 2D untuk sumber dan layer makeup.');
        outputCtx = output.getContext('2d', { alpha: false, desynchronized: true });
        if (!outputCtx) throw new Error('Browser tidak mendukung Canvas 2D untuk pratinjau Beauty.');
        const resizeOutput = () => {
          if (!output || !mount) return;
          const rect = mount.getBoundingClientRect();
          if (rect.width < 2 || rect.height < 2) return;
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const width = Math.round(rect.width * dpr);
          const height = Math.round(rect.height * dpr);
          if (output.width !== width || output.height !== height) {
            output.width = width;
            output.height = height;
            if (baseCanvas) { baseCanvas.width = width; baseCanvas.height = height; }
            if (makeupCanvas) { makeupCanvas.width = width; makeupCanvas.height = height; }
          }
          // Jeeliz reports face.x/y in the tracker canvas coordinate space.
          // Match its internal aspect ratio to the portrait output canvas;
          // otherwise 4:3 tracking coordinates are stretched onto 9:16 video
          // and the sticker appears oversized or slips away from the face.
          if (hidden && (hidden.width !== output.width || hidden.height !== output.height)) {
            hidden.width = output.width;
            hidden.height = output.height;
          }
        };
        resizeOutput();
        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(resizeOutput);
          resizeObserver.observe(mount);
        }
        const getCoverCrop = (sourceWidth: number, sourceHeight: number, targetWidth: number, targetHeight: number): FaceFrameCrop => {
          const scale = Math.max(targetWidth / sourceWidth, targetHeight / sourceHeight);
          const cropWidth = targetWidth / scale;
          const cropHeight = targetHeight / scale;
          return {
            sourceWidth,
            sourceHeight,
            cropX: (sourceWidth - cropWidth) / 2,
            cropY: (sourceHeight - cropHeight) / 2,
            cropWidth,
            cropHeight,
          };
        };
        const drawCover = (source: HTMLVideoElement) => {
          if (!output || !baseCtx) return;
          resizeOutput();
          const sw = source.videoWidth || 640;
          const sh = source.videoHeight || 480;
          // Keep the video crop and Face Landmarker coordinate transform identical.
          const crop = getCoverCrop(sw, sh, output.width, output.height);
          baseCtx.drawImage(source, crop.cropX, crop.cropY, crop.cropWidth, crop.cropHeight, 0, 0, output.width, output.height);
        };
        setStatus('Mengaktifkan kamera Jeeliz…');
        setStatus('Mengaktifkan pelacakan wajah Jeeliz dan pemrosesan kulit…');
        trackerTimer = window.setTimeout(() => {
          if (!stopped && !trackerReady) {
            const message = 'Jeeliz tidak memanggil callbackReady setelah 25 detik. WebGL dan akses model lolos pemeriksaan awal; periksa izin kamera browser atau kompatibilitas kamera/WebGL perangkat.';
            setStatus(message);
            onErrorRef.current?.(message);
          }
        }, 25000);
        window.JEELIZFACEFILTER?.init({
          canvasId: hidden.id,
          // Reuse the already-authorized Agora camera. Jeeliz must not call
          // getUserMedia or open a second physical camera.
          videoSettings: { videoElement: inputVideo },
          NNCPath: MODEL_PATH,
          maxFacesDetected: 1,
          callbackReady: (errCode: string | false, spec: { videoElement?: HTMLVideoElement }) => {
            if (stopped) return;
            if (errCode) {
              const message = 'Jeeliz gagal inisialisasi (' + String(errCode) + '). Periksa WebGL atau pemuatan model.';
              setStatus(message);
              onErrorRef.current?.(message);
              return;
            }
            trackerReady = true;
            if (trackerTimer) window.clearTimeout(trackerTimer);
            const video = spec?.videoElement || inputVideo;
            cameraVideo = video;
            if (!video) {
              const message = 'Jeeliz siap, tetapi spec.videoElement tidak tersedia.';
              setStatus(message);
              onErrorRef.current?.(message);
              return;
            }
            // The source belongs to Agora. Jeeliz only reads its frames; it must
            // never stop or replace the Agora-owned camera track.
            void video.play().catch(() => undefined);
            const capture = output?.captureStream?.(24);
            if (!capture) {
              const message = 'Browser ini tidak mendukung captureStream pada Canvas.';
              setStatus(message);
              onErrorRef.current?.(message);
              return;
            }
            if (!streamPublished) {
              streamPublished = true;
              streamRef.current = capture;
              onReadyRef.current?.(capture);
            }
            setReady(true);
            setStatus('Pelacak wajah Jeeliz siap — kamera aktif.');
          },
          callbackTrack: (face: any) => {
            if (stopped || !output || !baseCtx || !makeupCtx || !outputCtx) return;
            const source = cameraVideo;
            if (!source || source.readyState < 2) return;

            if (!ready) {
              setReady(true);
              setStatus('Kamera terhubung — Beauty aktif.');
            }
            const w = output.width;
            const h = output.height;
            if (!baseCtx || !makeupCtx || !baseCanvas || !makeupCanvas || !outputCtx) return;
            const settings = settingsRef.current;
            baseCtx.save();
            baseCtx.clearRect(0, 0, w, h);
            baseCtx.translate(w, 0);
            baseCtx.scale(-1, 1);
            drawCover(source);
            baseCtx.restore();
            makeupCtx.clearRect(0, 0, w, h);

            // Draw real transparent vector stickers from the local sprite pack.
            // Coordinates are derived from Jeeliz face tracking and follow head motion.
            const sticker = settings.sticker;
            const stickerIndex: Record<Exclude<FaceSticker, 'none'>, number> = {
              black_mask: 0, butterfly: 1, fantasy: 2, cat_ears: 3,
              glasses: 4, cat_mask: 5, crown: 6, hearts: 7,
            };
            if (sticker !== 'none' && face && face.detected > 0.5 && stickerImage.complete && stickerImage.naturalWidth > 0) {
              const index = stickerIndex[sticker];
              const cellW = stickerImage.naturalWidth / 4;
              const cellH = stickerImage.naturalHeight / 2;
              const sourceX = (index % 4) * cellW;
              const sourceY = Math.floor(index / 4) * cellH;
              // Jeeliz face.s is normalized against the tracker viewport. Use the
              // shorter output dimension so portrait phone video scales correctly.
              const faceW = Math.max(90, Math.min(w * 0.88, face.s * Math.min(w, h) * 2.35));
              const faceH = faceW * 0.92;
              const centerX = ((1 - face.x) / 2) * w;
              const centerY = ((1 - face.y) / 2) * h;
              const rotation = Number.isFinite(face.rz) ? -face.rz : 0;
              let drawW = faceW * 1.12;
              let drawH = faceH * 1.12;
              let drawY = -faceH * 0.52;
              if (sticker === 'glasses') {
                drawW = faceW * 1.02; drawH = faceH * 0.62; drawY = -faceH * 0.22;
              } else if (sticker === 'black_mask' || sticker === 'cat_mask') {
                drawW = faceW * 1.12; drawH = faceH * 0.94; drawY = -faceH * 0.05;
              } else if (sticker === 'cat_ears' || sticker === 'crown') {
                drawW = faceW * 1.18; drawH = faceH * 0.88; drawY = -faceH * 1.02;
              } else if (sticker === 'butterfly' || sticker === 'fantasy' || sticker === 'hearts') {
                drawW = faceW * 1.15; drawH = faceH * 1.02; drawY = -faceH * 0.58;
              }
              makeupCtx.save();
              makeupCtx.translate(centerX, centerY);
              makeupCtx.rotate(rotation);
              makeupCtx.drawImage(stickerImage, sourceX, sourceY, cellW, cellH,
                -drawW / 2, drawY, drawW, drawH);
              makeupCtx.restore();
            }

            // Composite skin processing and optional face sticker into Agora's
            // published canvas stream. Existing Android/Tencent code is untouched.
            // Mobile Android browsers can lose/black out a WebGL output context
            // when the Beauty panel opens. Keep the published camera path on 2D
            // canvas; Jeeliz still supplies face tracking for the AR overlays.
            const lookFilters: Record<BeautyEffect, string> = {
              original: 'none',
              natural: 'brightness(1.035) contrast(0.99) saturate(1.01)',
              bright: 'brightness(1.10) contrast(0.98) saturate(1.03)',
              tokyo: 'brightness(1.06) contrast(1.01) saturate(1.08)',
            };
            outputCtx.save();
            outputCtx.clearRect(0, 0, w, h);
            outputCtx.filter = settings.beautyEnabled ? lookFilters[settings.effect] : 'none';
            outputCtx.drawImage(baseCanvas, 0, 0, w, h);
            outputCtx.filter = 'none';
            outputCtx.drawImage(makeupCanvas, 0, 0, w, h);
            outputCtx.restore();
          },
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Beauty tidak dapat dijalankan.';
        setStatus(message);
        onError?.(message);
      }
    };

    void start();
    return () => {
      stopped = true;
      cleanup();
    };
  }, []);

  return (
    <View style={{ width: '100%', height: '100%', flex: 1, minHeight: 0, gap: 8 }}>
      <View nativeID="amora-jeeliz-preview" ref={mountRef} style={{ width: '100%', flex: 1, minHeight: 0, position: 'relative', overflow: 'hidden', borderRadius: 14, backgroundColor: '#09070d' }} />
      <View style={{ minHeight: 24, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {!ready ? <ActivityIndicator size="small" color="#F9A8D4" /> : <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#22C55E' }} />}
        <Text style={{ color: '#e4d6ef', fontSize: 12 }}>{status}</Text>
      </View>
      <Text style={{ color: '#bdaecb', fontSize: 11, lineHeight: 16 }}>
        Kamera tetap dari Agora. Jeeliz melacak wajah; sticker grafis transparan mengikuti posisi dan rotasi kepala.
      </Text>
    </View>
  );
}
