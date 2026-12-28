import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { WebGlBeautyRenderer } from '@/lib/webGlBeautyRenderer.web';

type BeautyEffect = 'original' | 'natural' | 'bright' | 'tokyo';
type Props = {
  inputVideo: HTMLVideoElement;
  onReady?: (stream: MediaStream) => void;
  onError?: (message: string) => void;
  effect?: BeautyEffect;
  beautyEnabled?: boolean;
  adjustments?: { smooth: number; bright: number; whiten: number; sharp: number };
};

/**
 * Standalone PWA fallback engine. It only reads the already-open Agora camera
 * video element and publishes a canvas-captured processed track. It never calls
 * getUserMedia and never owns/stops the physical camera.
 */
export function WebGlFallbackBeautyPreview({
  inputVideo,
  onReady,
  onError,
  effect = 'natural',
  beautyEnabled = true,
  adjustments = { smooth: 0.55, bright: 0.08, whiten: 0.1, sharp: 0.12 },
}: Props) {
  const mountRef = useRef<any>(null);
  const settingsRef = useRef({ effect, beautyEnabled, adjustments });
  settingsRef.current = { effect, beautyEnabled, adjustments };
  const onReadyRef = useRef(onReady);
  const onErrorRef = useRef(onError);
  onReadyRef.current = onReady;
  onErrorRef.current = onError;
  const [status, setStatus] = useState('Menyiapkan Beauty WebGL…');

  useEffect(() => {
    let stopped = false;
    let raf = 0;
    let output: HTMLCanvasElement | null = null;
    let base: HTMLCanvasElement | null = null;
    let makeup: HTMLCanvasElement | null = null;
    let baseCtx: CanvasRenderingContext2D | null = null;
    let makeupCtx: CanvasRenderingContext2D | null = null;
    let renderer: WebGlBeautyRenderer | null = null;
    let stream: MediaStream | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let readySent = false;

    const cleanup = () => {
      stopped = true;
      if (raf) cancelAnimationFrame(raf);
      resizeObserver?.disconnect();
      stream?.getTracks().forEach(track => track.stop());
      stream = null;
      renderer?.destroy();
      renderer = null;
      output?.remove();
      base?.remove();
      makeup?.remove();
    };

    const fail = (error: unknown) => {
      const message = error instanceof Error ? error.message : 'Beauty WebGL gagal dijalankan.';
      setStatus(message);
      onErrorRef.current?.(message);
    };

    const start = () => {
      try {
        if (!window.isSecureContext) throw new Error('Beauty WebGL membutuhkan HTTPS.');
        if (!inputVideo || inputVideo.readyState < 2) throw new Error('Kamera Agora belum siap.');
        const mount = mountRef.current ? document.getElementById('amora-webgl-fallback') : null;
        if (!mount) throw new Error('Area pratinjau WebGL tidak ditemukan.');

        output = document.createElement('canvas');
        output.width = 480;
        output.height = 848;
        output.style.position = 'absolute';
        output.style.inset = '0';
        output.style.width = '100%';
        output.style.height = '100%';
        output.style.objectFit = 'cover';
        output.style.display = 'block';
        mount.appendChild(output);

        base = document.createElement('canvas');
        base.width = output.width;
        base.height = output.height;
        makeup = document.createElement('canvas');
        makeup.width = output.width;
        makeup.height = output.height;
        baseCtx = base.getContext('2d', { alpha: false, desynchronized: true });
        makeupCtx = makeup.getContext('2d', { alpha: true });
        if (!baseCtx || !makeupCtx) throw new Error('Canvas 2D tidak didukung browser ini.');
        renderer = new WebGlBeautyRenderer(output);

        const resize = () => {
          if (!output || !base || !makeup || !mount) return;
          const rect = mount.getBoundingClientRect();
          if (rect.width < 2 || rect.height < 2) return;
          const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
          const width = Math.max(2, Math.round(rect.width * dpr));
          const height = Math.max(2, Math.round(rect.height * dpr));
          if (output.width !== width || output.height !== height) {
            output.width = width;
            output.height = height;
            base.width = width;
            base.height = height;
            makeup.width = width;
            makeup.height = height;
          }
        };
        resize();
        if (typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(resize);
          resizeObserver.observe(mount);
        }

        const capture = output.captureStream?.(24);
        if (!capture) throw new Error('Browser tidak mendukung Canvas captureStream.');
        stream = capture;

        const draw = () => {
          if (stopped || !output || !base || !makeup || !baseCtx || !makeupCtx || !renderer) return;
          if (inputVideo.readyState >= 2 && inputVideo.videoWidth > 0 && inputVideo.videoHeight > 0) {
            resize();
            const sw = inputVideo.videoWidth;
            const sh = inputVideo.videoHeight;
            const scale = Math.max(output.width / sw, output.height / sh);
            const cropW = output.width / scale;
            const cropH = output.height / scale;
            const cropX = (sw - cropW) / 2;
            const cropY = (sh - cropH) / 2;
            baseCtx.drawImage(inputVideo, cropX, cropY, cropW, cropH, 0, 0, output.width, output.height);
            makeupCtx.clearRect(0, 0, makeup.width, makeup.height);
            renderer.render(base, makeup, settingsRef.current.effect, settingsRef.current.beautyEnabled, settingsRef.current.adjustments);
            if (!readySent) {
              readySent = true;
              onReadyRef.current?.(capture);
              setStatus('Beauty cadangan WebGL aktif — kamera Agora digunakan bersama.');
            }
          }
          raf = requestAnimationFrame(draw);
        };
        setStatus('Menjalankan shader Beauty WebGL…');
        raf = requestAnimationFrame(draw);
      } catch (error) {
        fail(error);
      }
    };

    start();
    return cleanup;
  }, [inputVideo]);

  return (
    <View style={{ width: '100%', height: '100%', flex: 1, minHeight: 0, position: 'relative', overflow: 'hidden', backgroundColor: '#09070d' }}>
      <View nativeID="amora-webgl-fallback" ref={mountRef} style={{ ...({ position: 'absolute', inset: 0 } as any) }} />
      <View pointerEvents="none" style={{ position: 'absolute', left: 12, right: 12, bottom: 8 }}>
        <Text style={{ color: '#e4d6ef', fontSize: 12, textShadowColor: '#000', textShadowRadius: 4 }}>{status}</Text>
      </View>
    </View>
  );
}
