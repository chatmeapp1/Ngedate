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
type Props = {
  onReady?: (stream: MediaStream) => void;
  onError?: (message: string) => void;
  effect?: BeautyEffect;
  beautyEnabled?: boolean;
};

const SCRIPT_URL = 'https://appstatic.jeeliz.com/faceFilter/jeelizFaceFilter.js';
const MODEL_PATHS = [
  'https://appstatic.jeeliz.com/faceFilter/',
  'https://appstatic.jeeliz.com/faceFilter/neuralNets/',
];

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

export function JeelizBeautyPreview({ onReady, onError, effect = 'natural', beautyEnabled = true }: Props) {
  const settingsRef = useRef({ effect, beautyEnabled });
  settingsRef.current = { effect, beautyEnabled };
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
    let cameraVideo: HTMLVideoElement | null = null;
    let raf = 0;
    let trackerTimer = 0;
    let trackerReady = false;
    let streamPublished = false;
    let resizeObserver: ResizeObserver | null = null;

    const cleanup = () => {
      if (raf) cancelAnimationFrame(raf);
      if (trackerTimer) window.clearTimeout(trackerTimer);
      resizeObserver?.disconnect();
      try { window.JEELIZFACEFILTER?.destroy(); } catch { /* already stopped */ }
      streamRef.current?.getTracks().forEach(track => track.stop());
      streamRef.current = null;
      if (cameraVideo) { cameraVideo.pause(); cameraVideo.srcObject = null; cameraVideo.remove(); cameraVideo = null; }
      if (output) output.remove();
      if (hidden) hidden.remove();
    };

    const start = async () => {
      try {
        if (!window.isSecureContext) throw new Error('Kamera Beauty membutuhkan HTTPS.');
        const mount = mountRef.current ? document.getElementById('amora-jeeliz-preview') : null;
        if (!mount) throw new Error('Area pratinjau Beauty tidak ditemukan.');
        await loadJeeliz();
        if (stopped) return;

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

        // Jeeliz's hosted build documents the model beside the script; some
        // repository builds use a neuralNets subfolder. Probe both paths and
        // pass the exact working directory to NNCPath.
        let modelPath: string | null = null;
        let lastModelError = '';
        for (const candidate of MODEL_PATHS) {
          try {
            const response = await fetch(candidate + 'NN_DEFAULT.json', {
              method: 'GET',
              mode: 'cors',
              cache: 'force-cache',
            });
            if (response.ok) {
              modelPath = candidate;
              await response.body?.cancel();
              break;
            }
            lastModelError = 'HTTP ' + response.status + ' dari ' + candidate;
          } catch (error) {
            lastModelError = error instanceof Error ? error.message : String(error);
          }
        }
        if (!modelPath) {
          throw new Error('Model Jeeliz NN_DEFAULT.json tidak ditemukan pada lokasi CDN resmi (folder utama maupun neuralNets). Detail: ' + lastModelError + '. Periksa akses appstatic.jeeliz.com dari jaringan HP.');
        }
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
        output.style.borderRadius = '14px';
        mount.appendChild(output);

        const ctx = output.getContext('2d', { alpha: false });
        if (!ctx) throw new Error('Browser tidak mendukung Canvas 2D.');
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
          }
        };
        resizeOutput();
        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(resizeOutput);
          resizeObserver.observe(mount);
        }
        const drawCover = (source: HTMLVideoElement) => {
          if (!output || !ctx) return;
          resizeOutput();
          const sw = source.videoWidth || 640;
          const sh = source.videoHeight || 480;
          const targetRatio = output.width / output.height;
          const sourceRatio = sw / sh;
          let sx = 0, sy = 0, cropW = sw, cropH = sh;
          if (sourceRatio > targetRatio) {
            cropW = sh * targetRatio;
            sx = (sw - cropW) / 2;
          } else {
            cropH = sw / targetRatio;
            sy = (sh - cropH) / 2;
          }
          ctx.drawImage(source, sx, sy, cropW, cropH, 0, 0, output.width, output.height);
        };
        setStatus('Mengaktifkan kamera Jeeliz…');
        trackerTimer = window.setTimeout(() => {
          if (!stopped && !trackerReady) {
            const message = 'Jeeliz tidak memanggil callbackReady setelah 25 detik. WebGL dan akses model lolos pemeriksaan awal; periksa izin kamera browser atau kompatibilitas kamera/WebGL perangkat.';
            setStatus(message);
            onErrorRef.current?.(message);
          }
        }, 25000);
        window.JEELIZFACEFILTER?.init({
          canvasId: hidden.id,
          NNCPath: modelPath,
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
            const video = spec?.videoElement;
            cameraVideo = video || null;
            if (!video) {
              const message = 'Jeeliz siap, tetapi spec.videoElement tidak tersedia.';
              setStatus(message);
              onErrorRef.current?.(message);
              return;
            }
            // Jeeliz owns the camera stream. Use the exact video element returned
            // by callbackReady; do not wait for the unsupported onWebcamGet hook.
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
            if (stopped || !output || !ctx) return;
            const source = cameraVideo;
            if (!source || source.readyState < 2) return;

            if (!ready) {
              setReady(true);
              setStatus('Kamera terhubung — Beauty aktif.');
            }
            const w = output.width;
            const h = output.height;
            ctx.save();
            const settings = settingsRef.current;
            const filters: Record<BeautyEffect, string> = {
              original: 'none',
              natural: 'brightness(1.06) saturate(1.04) contrast(0.98)',
              bright: 'brightness(1.16) saturate(1.10) contrast(0.96)',
              tokyo: 'brightness(1.08) saturate(1.28) contrast(1.04) hue-rotate(-5deg)',
            };
            ctx.filter = settings.beautyEnabled ? filters[settings.effect] : 'none';
            ctx.translate(w, 0);
            ctx.scale(-1, 1);
            drawCover(source);
            ctx.restore();
            ctx.filter = 'none';

            const state = Array.isArray(face) ? face[0] : face;
            if (settings.beautyEnabled && settings.effect !== 'original' && state?.detected > 0.5) {
              const cx = (0.5 + state.x * 0.5) * w;
              const cy = (0.5 - state.y * 0.5) * h;
              const radius = Math.max(12, state.s * w * 0.12);
              const cheek = (x: number) => {
                const g = ctx!.createRadialGradient(x, cy + radius * 0.22, 1, x, cy + radius * 0.22, radius * 0.42);
                g.addColorStop(0, 'rgba(255,105,160,0.28)');
                g.addColorStop(1, 'rgba(255,105,160,0)');
                ctx!.fillStyle = g;
                ctx!.beginPath();
                ctx!.arc(x, cy + radius * 0.22, radius * 0.42, 0, Math.PI * 2);
                ctx!.fill();
              };
              cheek(cx - radius * 0.78);
              cheek(cx + radius * 0.78);
              ctx.save();
              ctx.translate(w - cx, cy - radius * 0.9);
              ctx.scale(-1, 1);
              ctx.font = Math.max(22, radius * 0.42) + 'px sans-serif';
              ctx.textAlign = 'center';
              ctx.fillText('✦', 0, 0);
              ctx.restore();
            }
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
      <View nativeID="amora-jeeliz-preview" ref={mountRef} style={{ width: '100%', height: '100%', flex: 1, minHeight: 0, position: 'relative', overflow: 'hidden', borderRadius: 14, backgroundColor: '#09070d' }} />
      <View style={{ minHeight: 24, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {!ready ? <ActivityIndicator size="small" color="#F9A8D4" /> : <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#22C55E' }} />}
        <Text style={{ color: '#e4d6ef', fontSize: 12 }}>{status}</Text>
      </View>
      <Text style={{ color: '#bdaecb', fontSize: 11, lineHeight: 16 }}>
        Hasil Canvas Beauty ini dapat dipublikasikan ke Agora sebagai video khusus setelah host memilih Gunakan Beauty.
      </Text>
    </View>
  );
}
