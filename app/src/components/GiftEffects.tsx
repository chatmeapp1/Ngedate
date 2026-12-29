import { LinearGradient } from 'expo-linear-gradient';
import { giftVideoUri } from '@/lib/giftCache';
import { alphaVideoView } from '../../modules/alpha-video';
import { Avatar, Diamond } from '@/components/ui';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, ImageBackground, Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from '@/components/I18nText';
import { GiftIcon } from '@/components/GiftIcon';
import { holdLowQuality } from '@/lib/agoraLive';
import { compact, number } from '@/lib/format';
import type { GiftFx } from '@/lib/giftFx';

const ND = true; // useNativeDriver: semua animasi di sini hanya transform & opacity

export type GiftItem = Extract<GiftFx, { kind: 'gift' }>;
type Done = (key: string) => void;

// ---------------------------------------------------------------------------
// Jenis efek per gift (dari ikon). Gift lain: hujan (biasa) atau ledakan (mewah).
// ---------------------------------------------------------------------------
export type EffectKind = 'rain' | 'luxury' | 'drive' | 'sail' | 'rise';

const BY_ICON: Record<string, EffectKind> = {
  '🏎': 'drive',
  '🚗': 'drive',
  '🛥': 'sail',
  '🚢': 'sail',
  '🏰': 'rise',
};

export function effectKind(fx: GiftItem): EffectKind {
  const icon = (fx.icon || '').replace(/️/g, '');
  return BY_ICON[icon] ?? (fx.luxury ? 'luxury' : 'rain');
}

// Kerangka waktu bersama: t berjalan 0 -> 1 selama `ms`, lalu memudar 0,5 detik
function useRun(fx: GiftItem, ms: number, onDone: Done) {
  const t = useRef(new Animated.Value(0)).current;
  const out = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.sequence([
      Animated.timing(t, { toValue: 1, duration: ms, easing: Easing.linear, useNativeDriver: ND }),
      Animated.timing(out, { toValue: 1, duration: 500, useNativeDriver: ND }),
    ]).start(() => onDone(fx.key));
    const safety = setTimeout(() => onDone(fx.key), ms + 2500); // pengaman jika animasi tersendat
    return () => clearTimeout(safety);
  }, [t, out, ms, onDone, fx.key]);
  const fade = out.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });
  return { t, fade };
}

function Backdrop({ t, fade, colors }: { t: Animated.Value; fade: Animated.AnimatedInterpolation<number>; colors: readonly [string, string, ...string[]] }) {
  const appear = t.interpolate({ inputRange: [0, 0.08], outputRange: [0, 1], extrapolate: 'clamp' });
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { opacity: Animated.multiply(appear, fade) }]}>
      <LinearGradient colors={colors} style={StyleSheet.absoluteFill} />
    </Animated.View>
  );
}

// ---------------------------------------------------------------------------
// Gambar gift tunggal di tengah layar: muncul, bergoyang sebentar, lalu memudar pelan (gift biasa dan hadiah Lucky Box)
// ---------------------------------------------------------------------------
export function PopImage({ icon, imageUrl, size = 130, onDone }: { icon: string | null; imageUrl: string | null; size?: number; onDone: () => void }) {
  const pop = useRef(new Animated.Value(0)).current;
  const wig = useRef(new Animated.Value(0)).current;
  const fade = useRef(new Animated.Value(1)).current;
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    Animated.sequence([
      Animated.spring(pop, { toValue: 1, friction: 5, tension: 130, useNativeDriver: ND }),
      Animated.loop(
        Animated.sequence([
          Animated.timing(wig, { toValue: 1, duration: 130, easing: Easing.linear, useNativeDriver: ND }),
          Animated.timing(wig, { toValue: -1, duration: 260, easing: Easing.linear, useNativeDriver: ND }),
          Animated.timing(wig, { toValue: 0, duration: 130, easing: Easing.linear, useNativeDriver: ND }),
        ]),
        { iterations: 2 }
      ),
      Animated.timing(fade, { toValue: 0, duration: 1300, easing: Easing.in(Easing.quad), useNativeDriver: ND }),
    ]).start(() => done.current());
    const safety = setTimeout(() => done.current(), 5000);
    return () => clearTimeout(safety);
  }, [pop, wig, fade]);
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
      <Animated.View style={{ opacity: fade, transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) }, { rotate: wig.interpolate({ inputRange: [-1, 1], outputRange: ['-8deg', '8deg'] }) }] }}>
        <GiftIcon icon={icon} imageUrl={imageUrl} size={size} />
      </Animated.View>
    </View>
  );
}

export function PopEffect({ fx, onDone }: { fx: GiftItem; onDone: Done }) {
  return <PopImage icon={fx.icon} imageUrl={fx.imageUrl} onDone={() => onDone(fx.key)} />;
}

// ---------------------------------------------------------------------------
// Hujan: ikon gift berjatuhan dari atas (tidak dipakai lagi untuk gift biasa)
// ---------------------------------------------------------------------------
export function RainEffect({ fx, onDone }: { fx: GiftItem; onDone: Done }) {
  const { width, height } = useWindowDimensions();
  const { t, fade } = useRun(fx, 2800, onDone);
  const items = useMemo(
    () =>
      Array.from({ length: Math.min(26, 10 + Math.min(fx.count, 16)) }, () => ({
        x: Math.random() * (width - 50),
        size: 28 + Math.random() * 22,
        delay: Math.random() * 0.45,
        sway: (Math.random() - 0.5) * 70,
        spin: (Math.random() - 0.5) * 240,
      })),
    [width, fx.count]
  );
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {items.map((p, i) => (
        <Animated.View
          key={i}
          style={{
            position: 'absolute',
            left: p.x,
            top: 0,
            opacity: fade,
            transform: [
              { translateY: t.interpolate({ inputRange: [0, p.delay, 1], outputRange: [-90, -90, height + 90] }) },
              { translateX: t.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, p.sway, -p.sway] }) },
              { rotate: t.interpolate({ inputRange: [0, 1], outputRange: ['0deg', `${p.spin}deg`] }) },
            ],
          }}
        >
          <GiftIcon icon={fx.icon} imageUrl={fx.imageUrl} size={p.size} />
        </Animated.View>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Mobil: melaju melintasi layar dengan garis kecepatan dan getaran
// ---------------------------------------------------------------------------
export function DriveEffect({ fx, onDone }: { fx: GiftItem; onDone: Done }) {
  const { width, height } = useWindowDimensions();
  const { t, fade } = useRun(fx, 2600, onDone);
  const streaks = useMemo(() => Array.from({ length: 8 }, (_, i) => ({ y: -70 + i * 20 + Math.random() * 8, w: 90 + Math.random() * 110, o: 0.35 + Math.random() * 0.4 })), []);
  const shake = t.interpolate({
    inputRange: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1],
    outputRange: [0, 4, -4, 4, -4, 3, -3, 3, -2, 1, 0],
  });
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Backdrop t={t} fade={fade} colors={['rgba(15,23,42,0.85)', 'rgba(30,27,75,0.75)', 'rgba(15,23,42,0.85)']} />
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: fade, justifyContent: 'center' }]}>
        <View style={{ height: 190, justifyContent: 'center' }}>
          {streaks.map((st, i) => (
            <Animated.View
              key={i}
              style={{
                position: 'absolute',
                top: 95 + st.y,
                width: st.w,
                height: 3,
                borderRadius: 2,
                backgroundColor: `rgba(255,255,255,${st.o})`,
                transform: [{ translateX: t.interpolate({ inputRange: [0, 1], outputRange: [width + 200, -width * 0.6] }) }],
              }}
            />
          ))}
          <Animated.View
            style={{
              position: 'absolute',
              top: 25,
              transform: [
                { translateX: t.interpolate({ inputRange: [0, 0.3, 0.7, 1], outputRange: [-190, width * 0.3, width * 0.5, width + 190] }) },
                { translateY: shake },
              ],
            }}
          >
            <GiftIcon icon={fx.icon} imageUrl={fx.imageUrl} size={140} />
          </Animated.View>
        </View>
      </Animated.View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Kapal: berlayar di atas ombak
// ---------------------------------------------------------------------------
export function SailEffect({ fx, onDone }: { fx: GiftItem; onDone: Done }) {
  const { width, height } = useWindowDimensions();
  const { t, fade } = useRun(fx, 3400, onDone);
  const bob = t.interpolate({ inputRange: [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1], outputRange: [0, -12, 0, 12, 0, -12, 0, 12, 0] });
  // Deretan ikon terpisah (bukan satu teks panjang) supaya tidak terpotong "…"
  const wave = (offset: number, y: number, size: number, op: number) => (
    <Animated.View
      style={{
        position: 'absolute',
        top: y,
        left: -80,
        flexDirection: 'row',
        opacity: op,
        transform: [{ translateX: t.interpolate({ inputRange: [0, 1], outputRange: [offset, offset - 150] }) }],
      }}
    >
      {Array.from({ length: Math.ceil((width + 400) / (size * 1.15)) }, (_, i) => (
        <Text key={i} style={{ fontSize: size, marginRight: size * 0.15 }}>
          🌊
        </Text>
      ))}
    </Animated.View>
  );
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Backdrop t={t} fade={fade} colors={['rgba(8,47,73,0.88)', 'rgba(7,89,133,0.78)', 'rgba(8,47,73,0.9)']} />
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: fade }]}>
        <Animated.View
          style={{
            position: 'absolute',
            top: height * 0.34,
            transform: [
              { translateX: t.interpolate({ inputRange: [0, 1], outputRange: [-170, width + 40] }) },
              { translateY: bob },
            ],
          }}
        >
          <GiftIcon icon={fx.icon} imageUrl={fx.imageUrl} size={150} />
        </Animated.View>
        {wave(0, height * 0.34 + 120, 38, 0.95)}
        {wave(-40, height * 0.34 + 150, 34, 0.7)}
      </Animated.View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Istana: naik dari bawah dengan kembang api
// ---------------------------------------------------------------------------
function Burst({ t, start, x, y, color }: { t: Animated.Value; start: number; x: number; y: number; color: string }) {
  const p = t.interpolate({ inputRange: [0, start, start + 0.22, 1], outputRange: [0, 0, 1, 1], extrapolate: 'clamp' });
  const op = t.interpolate({ inputRange: [0, start, start + 0.04, start + 0.2, start + 0.24, 1], outputRange: [0, 0, 1, 1, 0, 0] });
  return (
    <>
      {Array.from({ length: 9 }, (_, i) => {
        const a = (i / 9) * Math.PI * 2;
        return (
          <Animated.Text
            key={i}
            style={{
              position: 'absolute',
              left: x,
              top: y,
              fontSize: 22,
              opacity: op,
              color,
              transform: [
                { translateX: p.interpolate({ inputRange: [0, 1], outputRange: [0, Math.cos(a) * 80] }) },
                { translateY: p.interpolate({ inputRange: [0, 1], outputRange: [0, Math.sin(a) * 80] }) },
                { scale: p.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.4, 1.2, 0.6] }) },
              ],
            }}
          >
            ✨
          </Animated.Text>
        );
      })}
    </>
  );
}

export function RiseEffect({ fx, onDone }: { fx: GiftItem; onDone: Done }) {
  const { width, height } = useWindowDimensions();
  const { t, fade } = useRun(fx, 3400, onDone);
  const bursts = useMemo(
    () =>
      [0.18, 0.3, 0.42, 0.54, 0.66, 0.76].map((start, i) => ({
        start,
        x: 40 + ((i * 97) % (width - 90)),
        y: height * (0.14 + ((i * 37) % 26) / 100),
        color: ['#FDE68A', '#F9A8D4', '#C4B5FD', '#86EFAC'][i % 4],
      })),
    [width, height]
  );
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Backdrop t={t} fade={fade} colors={['rgba(46,16,101,0.88)', 'rgba(131,24,67,0.72)', 'rgba(17,10,30,0.9)']} />
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: fade, alignItems: 'center', justifyContent: 'center' }]}>
        {bursts.map((b, i) => (
          <Burst key={i} t={t} start={b.start} x={b.x} y={b.y} color={b.color} />
        ))}
        <Animated.View
          style={{
            transform: [
              { translateY: t.interpolate({ inputRange: [0, 0.25, 1], outputRange: [height * 0.3, 0, -12] }) },
              { scale: t.interpolate({ inputRange: [0, 0.25, 0.4, 1], outputRange: [0.3, 1.15, 1, 1.1] }) },
            ],
          }}
        >
          <GiftIcon icon={fx.icon} imageUrl={fx.imageUrl} size={190} />
        </Animated.View>
      </Animated.View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Efek MP4 layar penuh: diputar sepanjang videonya (maksimal 30 detik), lalu memudar halus.
// Jika video gagal dimuat / terlalu lama, onFail -> efek bawaan dipakai.
// ---------------------------------------------------------------------------
export const VIDEO_MAX_MS = 30000;
const VIDEO_FADE_OUT_MS = 700;

export function VideoEffect(props: { fx: GiftItem; onDone: Done; onFail: (key: string) => void }) {
  if (Platform.OS === 'web') return <WebVideoEffect {...props} />;
  return <NativeVideoEffect {...props} />;
}

/** iPhone Safari/PWA uses a real inline HTML video element for reliable muted autoplay. */
function WebVideoEffect({ fx, onDone, onFail }: { fx: GiftItem; onDone: Done; onFail: (key: string) => void }) {
  const hostRef = useRef<any>(null);

  useEffect(() => {
    const host = hostRef.current as HTMLElement | null;
    if (!host || (!fx.videoUrl && !fx.alphaUrl)) return;
    let started = false;
    let finished = false;
    let release: (() => void) | null = null;
    let finishTimer: ReturnType<typeof setTimeout> | undefined;
    let frameId = 0;
    let canvas: HTMLCanvasElement | null = null;
    let canvasCtx: CanvasRenderingContext2D | null = null;
    let maskCanvas: HTMLCanvasElement | null = null;
    let maskCtx: CanvasRenderingContext2D | null = null;
    const hasAlpha = !!(fx.alphaUrl && fx.alphaLayout);
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.src = hasAlpha ? (fx.alphaUrl as string) : (fx.videoUrl as string);
    video.autoplay = true;
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.controls = false;
    video.loop = false;
    video.setAttribute('muted', '');
    video.setAttribute('autoplay', '');
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');

    if (hasAlpha) {
      canvas = document.createElement('canvas');
      canvas.setAttribute('aria-hidden', 'true');
      Object.assign(canvas.style, {
        position: 'absolute', inset: '0', width: '100%', height: '100%',
        background: 'transparent', opacity: '0', transition: 'opacity 350ms ease',
        pointerEvents: 'none'
      });
      host.appendChild(canvas);
      canvasCtx = canvas.getContext('2d', { willReadFrequently: true });
      maskCanvas = document.createElement('canvas');
      maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true });
    } else {
      Object.assign(video.style, {
        position: 'absolute', inset: '0', width: '100%', height: '100%',
        objectFit: 'contain', background: 'transparent', mixBlendMode: 'screen',
        opacity: '0', transition: 'opacity 350ms ease', pointerEvents: 'none'
      });
      host.appendChild(video);
    }

    const getRects = () => {
      const layout = fx.alphaLayout || 'half';
      if (layout === 'half-r') return { color: [0.5, 0, 0.5, 1], mask: [0, 0, 0.5, 1] };
      if (layout.startsWith('vap:')) {
        const values = layout.slice(4).split(',').map((v) => Number(v.trim()));
        if (values.length === 8 && values.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)) {
          return { color: values.slice(0, 4), mask: values.slice(4, 8) };
        }
      }
      return { color: [0, 0, 0.5, 1], mask: [0.5, 0, 0.5, 1] };
    };

    const drawAlphaFrame = () => {
      if (!canvas || !canvasCtx || !maskCanvas || !maskCtx || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
      const width = Math.max(1, host.clientWidth);
      const height = Math.max(1, host.clientHeight);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pixelW = Math.max(1, Math.round(width * dpr));
      const pixelH = Math.max(1, Math.round(height * dpr));
      if (canvas.width !== pixelW || canvas.height !== pixelH) {
        canvas.width = pixelW;
        canvas.height = pixelH;
        maskCanvas.width = pixelW;
        maskCanvas.height = pixelH;
      }
      const { color, mask } = getRects();
      const sourceW = video.videoWidth;
      const sourceH = video.videoHeight;
      const colorW = sourceW * color[2];
      const colorH = sourceH * color[3];
      if (!sourceW || !sourceH || !colorW || !colorH) return;
      const drawW = pixelW;
      const drawH = drawW / (colorW / colorH);
      const top = (pixelH - drawH) / 2;
      canvasCtx.clearRect(0, 0, pixelW, pixelH);
      maskCtx.clearRect(0, 0, pixelW, pixelH);
      canvasCtx.drawImage(video, sourceW * color[0], sourceH * color[1], colorW, colorH, 0, top, drawW, drawH);
      maskCtx.drawImage(video, sourceW * mask[0], sourceH * mask[1], sourceW * mask[2], sourceH * mask[3], 0, top, drawW, drawH);
      try {
        const colorFrame = canvasCtx.getImageData(0, 0, pixelW, pixelH);
        const maskFrame = maskCtx.getImageData(0, 0, pixelW, pixelH);
        const pixels = colorFrame.data;
        const maskPixels = maskFrame.data;
        for (let i = 0; i < pixels.length; i += 4) {
          pixels[i + 3] = Math.max(0, Math.min(255, Math.round(((maskPixels[i + 1] / 255 - 0.02) / 0.96) * 255)));
        }
        canvasCtx.putImageData(colorFrame, 0, 0);
      } catch (error) {
        if (!finished) {
          finished = true;
          console.error('[Amora Gift Alpha] Canvas alpha extraction failed', {
            giftKey: fx.key,
            alphaUrl: fx.alphaUrl,
            videoWidth: video.videoWidth,
            videoHeight: video.videoHeight,
            error,
          });
          onFail(fx.key);
        }
      }
    };

    const renderFrame = () => {
      if (finished) return;
      if (hasAlpha) drawAlphaFrame();
      if (!finished) frameId = window.requestAnimationFrame(renderFrame);
    };

    const finish = () => {
      if (finished) return;
      finished = true;
      if (frameId) window.cancelAnimationFrame(frameId);
      if (canvas) canvas.style.opacity = '0';
      else video.style.opacity = '0';
      window.setTimeout(() => onDone(fx.key), VIDEO_FADE_OUT_MS);
    };
    const start = () => {
      if (started || finished) return;
      video.muted = true;
      const result = video.play();
      if (result && typeof result.then === 'function') {
        result.then(() => {
          if (finished) return;
          started = true;
          release = holdLowQuality();
          if (hasAlpha) {
            drawAlphaFrame();
            if (canvas) canvas.style.opacity = '1';
            frameId = window.requestAnimationFrame(renderFrame);
          } else video.style.opacity = '1';
          const ms = Number.isFinite(video.duration) && video.duration > 0 ? Math.min(video.duration * 1000, VIDEO_MAX_MS) : VIDEO_MAX_MS;
          finishTimer = setTimeout(finish, Math.max(900, ms - VIDEO_FADE_OUT_MS));
        }).catch(() => {});
      } else {
        started = true;
        release = holdLowQuality();
        if (hasAlpha) {
          drawAlphaFrame();
          if (canvas) canvas.style.opacity = '1';
          frameId = window.requestAnimationFrame(renderFrame);
        } else video.style.opacity = '1';
      }
    };
    video.addEventListener('canplay', start);
    video.addEventListener('loadeddata', start);
    video.addEventListener('ended', finish);
    video.addEventListener('error', () => { if (!started && !finished) onFail(fx.key); });
    if (video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) start();
    const failTimer = setTimeout(() => { if (!started && !finished) onFail(fx.key); }, 20000);
    const safetyTimer = setTimeout(finish, VIDEO_MAX_MS + 4500);
    return () => {
      finished = true;
      clearTimeout(failTimer);
      clearTimeout(safetyTimer);
      if (finishTimer) clearTimeout(finishTimer);
      if (frameId) window.cancelAnimationFrame(frameId);
      release?.();
      video.pause();
      video.removeAttribute('src');
      video.load();
      video.remove();
      canvas?.remove();
      maskCanvas?.remove();
    };
  }, [fx.key, fx.videoUrl, fx.alphaUrl, fx.alphaLayout, onDone, onFail]);

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {!fx.alphaUrl && fx.blend && fx.dim ? <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(8,4,20,' + (fx.dimAlpha ?? 0.82) + ')' }]} /> : null}
      <View ref={hostRef} style={StyleSheet.absoluteFill} />
    </View>
  );
}

function NativeVideoEffect({ fx, onDone, onFail }: { fx: GiftItem; onDone: Done; onFail: (key: string) => void }) {
  const opacity = useRef(new Animated.Value(0)).current;
  // useCaching: video gift yang sudah pernah diputar tersimpan di perangkat, jadi tayang cepat dan hemat kuota saat dikirim lagi
  const player = useVideoPlayer({ uri: giftVideoUri(fx.videoUrl as string), useCaching: true }, (p) => {
    p.loop = false;
    // Suara ikut videonya. Kalau admin mengunggah suara gift terpisah, suara itulah yang dipakai (hindari suara ganda).
    // iOS Safari/PWA blocks autoplay when a video has an audio track. Gift audio is
    // already played separately by giftFx, so keep the visual effect muted on Web.
    p.muted = Platform.OS === 'web' || !!fx.soundUrl;
  });

  useEffect(() => {
    let started = false;
    let finished = false;
    let release: (() => void) | null = null;
    const timers: ReturnType<typeof setTimeout>[] = [];

    const finish = () => {
      if (finished) return;
      finished = true;
      Animated.timing(opacity, { toValue: 0, duration: VIDEO_FADE_OUT_MS, easing: Easing.in(Easing.quad), useNativeDriver: ND }).start(() => {
        try {
          player.pause();
        } catch {
          // player sudah dilepas
        }
        onDone(fx.key);
      });
    };

    const begin = () => {
      if (started || finished) return;
      started = true;
      if (!release) release = holdLowQuality();
      player.play();
      Animated.timing(opacity, { toValue: 1, duration: 350, useNativeDriver: ND }).start();
      // Lama tayang = durasi video, paling lama 30 detik; pemudaran selesai tepat di batas itu
      const dur = player.duration > 0 ? Math.min(player.duration * 1000, VIDEO_MAX_MS) : VIDEO_MAX_MS;
      timers.push(setTimeout(finish, Math.max(900, dur - VIDEO_FADE_OUT_MS)));
    };

    const sub = player.addListener('statusChange', ({ status }) => {
      if (status === 'readyToPlay') begin();
      else if (status === 'error' && !started) onFail(fx.key);
    });
    const end = player.addListener('playToEnd', finish);
    if (player.status === 'readyToPlay') begin();
    // Tidak siap dalam 20 detik (unduhan pertama bisa lambat, gift panjang berukuran besar): dilewati saja
    timers.push(setTimeout(() => !started && onFail(fx.key), 20000));
    // Pengaman mutlak
    timers.push(setTimeout(finish, VIDEO_MAX_MS + 4500));

    return () => {
      sub.remove();
      end.remove();
      timers.forEach(clearTimeout);
      release?.();
    };
  }, [player, opacity, fx.key, onDone, onFail]);

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {fx.blend && fx.dim ? <Animated.View style={[StyleSheet.absoluteFill, { opacity, backgroundColor: `rgba(8,4,20,${fx.dimAlpha ?? 0.82})` }]} /> : null}
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          { opacity },
          Platform.OS === 'web' ? ({ mixBlendMode: 'screen' } as any) : fx.blend ? { mixBlendMode: 'screen' } : null,
        ]}
      >
        <VideoView
          player={player}
          style={[
            StyleSheet.absoluteFill,
            Platform.OS === 'web' ? ({ width: '100%', height: '100%', objectFit: 'cover', mixBlendMode: 'screen', backgroundColor: 'transparent' } as any) : null,
          ]}
          contentFit="cover"
          nativeControls={false}
          allowsPictureInPicture={false}
          surfaceType="textureView"
        />
      </Animated.View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Efek video alpha dua sisi (warna + mask) lewat pemutar native: transparan murni tanpa latar hitam.
// Gagal / APK lama -> onFail, lalu efek video biasa (versi berlatar hitam) dipakai.
// ---------------------------------------------------------------------------
export function AlphaVideoEffect({ fx, onDone, onFail }: { fx: GiftItem; onDone: Done; onFail: (key: string) => void }) {
  const Native = alphaVideoView();
  const opacity = useRef(new Animated.Value(0)).current;
  const st = useRef({ started: false, finished: false, release: null as null | (() => void), timers: [] as ReturnType<typeof setTimeout>[] }).current;
  const alpha = fx.kind === 'gift' ? fx.alphaUrl : null;
  const layout = fx.kind === 'gift' ? fx.alphaLayout : null;

  const finish = useCallback(() => {
    if (st.finished) return;
    st.finished = true;
    Animated.timing(opacity, { toValue: 0, duration: VIDEO_FADE_OUT_MS, easing: Easing.in(Easing.quad), useNativeDriver: ND }).start(() => onDone(fx.key));
  }, [st, opacity, onDone, fx.key]);

  useEffect(() => {
    // Tidak siap dalam 20 detik: pakai video biasa
    st.timers.push(setTimeout(() => !st.started && !st.finished && onFail(fx.key), 20000));
    st.timers.push(setTimeout(finish, VIDEO_MAX_MS + 4500));
    return () => {
      st.timers.forEach(clearTimeout);
      st.release?.();
    };
  }, [st, finish, onFail, fx.key]);

  if (!Native || !alpha || !layout) return null;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity }]}>
        <Native
          style={StyleSheet.absoluteFill}
          source={giftVideoUri(alpha)}
          layout={layout}
          muted={!!fx.soundUrl}
          onReady={(e) => {
            if (st.started || st.finished) return;
            st.started = true;
            st.release = holdLowQuality();
            Animated.timing(opacity, { toValue: 1, duration: 300, useNativeDriver: ND }).start();
            const d = e.nativeEvent.duration;
            const dur = d > 0 ? Math.min(d * 1000, VIDEO_MAX_MS) : VIDEO_MAX_MS;
            st.timers.push(setTimeout(finish, Math.max(900, dur - VIDEO_FADE_OUT_MS)));
          }}
          onEnd={finish}
          onError={() => (st.started ? finish() : onFail(fx.key))}
        />
      </Animated.View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Banner gift ala live streaming di kiri atas, dengan hitungan combo
// ---------------------------------------------------------------------------
export interface BannerData {
  id: string;
  from: string;
  fromAvatar?: string | null;
  name: string;
  icon: string | null;
  imageUrl: string | null;
  count: number; // total gift beruntun dari pengirim yang sama
  income?: number; // host: total diamond yang diterima dari gift beruntun ini
  bump: number; // bertambah tiap combo, memicu animasi angka
  until: number; // kapan banner hilang (ms epoch)
}

export function GiftBanner({ b, onGone }: { b: BannerData; onGone: (id: string, until: number) => void }) {
  const slide = useRef(new Animated.Value(0)).current;
  const pop = useRef(new Animated.Value(1)).current;
  const fade = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    Animated.spring(slide, { toValue: 1, friction: 7, tension: 80, useNativeDriver: ND }).start();
  }, [slide]);

  useEffect(() => {
    pop.setValue(1.8);
    Animated.spring(pop, { toValue: 1, friction: 4, tension: 220, useNativeDriver: ND }).start();
  }, [b.bump, pop]);

  useEffect(() => {
    fade.setValue(1);
    const t = setTimeout(
      () => Animated.timing(fade, { toValue: 0, duration: 450, useNativeDriver: ND }).start(() => onGone(b.id, b.until)),
      Math.max(0, b.until - Date.now())
    );
    return () => clearTimeout(t);
  }, [b.until, b.id, fade, onGone]);

  return (
    <Animated.View
      style={{
        opacity: fade,
        transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [-280, 0] }) }],
      }}
    >
      <ImageBackground source={require('../../assets/announce-send-plate.webp')} resizeMode="stretch" style={s.banner}>
        <View style={s.avatar}>
          <Avatar uri={b.fromAvatar} name={b.from} size={22} />
        </View>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text style={[s.from, { flexShrink: 1 }]} numberOfLines={1}>
              {b.from}
            </Text>
            {b.income ? (
              <Text style={s.income} numberOfLines={1}>
                +{compact(b.income)} <Diamond size={10} />
              </Text>
            ) : null}
          </View>
          <Text style={s.sub} numberOfLines={1}>
            mengirim {b.name}
          </Text>
        </View>
        <GiftIcon icon={b.icon} imageUrl={b.imageUrl} size={22} />
        <Animated.Text style={[s.count, { transform: [{ scale: pop }] }]}>x{number(b.count)}</Animated.Text>
      </ImageBackground>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  banner: { width: '100%', maxWidth: 340, minWidth: 0, height: 46, flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 12, paddingRight: 14, alignSelf: 'flex-start' },
  avatar: { width: 25, height: 25, borderRadius: 13, backgroundColor: '#FDE9A8', borderWidth: 1.5, borderColor: '#F5C451', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  from: { color: '#FDE9A8', fontWeight: '600', fontSize: 9.5 },
  sub: { color: 'rgba(255,255,255,0.9)', fontSize: 8.5, fontWeight: '400' },
  income: { color: '#FDE68A', fontSize: 8.5, fontWeight: '600' },
  count: { color: '#FCD34D', fontWeight: '800', fontSize: 15, fontStyle: 'italic', textShadowColor: 'rgba(0,0,0,0.45)', textShadowRadius: 4, textShadowOffset: { width: 0, height: 1 } },
});
