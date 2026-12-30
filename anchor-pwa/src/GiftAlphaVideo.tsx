import { useEffect, useRef, useState } from 'react';

type Props = { src: string; layout: string; poster?: string; className?: string; onEnded?: () => void };

// Browser equivalent of Android AlphaVideoView: color plane + green-channel alpha mask.
export default function GiftAlphaVideo({ src, layout, poster, className, onEnded }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d', { willReadFrequently: true });
    if (!video || !canvas || !ctx) { setFailed(true); return; }
    let raf = 0;
    let stopped = false;
    const W = 480, H = 480;
    canvas.width = W; canvas.height = H;

    const rects = (() => {
      if (layout.startsWith('vap:')) {
        const n = layout.slice(4).split(',').map(Number);
        if (n.length === 8 && n.every(v => Number.isFinite(v) && v >= 0 && v <= 1) && n[2] > 0 && n[3] > 0 && n[6] > 0 && n[7] > 0) {
          return { color: n.slice(0,4), mask: n.slice(4,8) };
        }
      }
      return layout === 'half-r'
        ? { color: [0.5,0,0.5,1], mask: [0,0,0.5,1] }
        : { color: [0,0,0.5,1], mask: [0.5,0,0.5,1] };
    })();
    const color = document.createElement('canvas');
    const mask = document.createElement('canvas');
    color.width = mask.width = W; color.height = mask.height = H;
    const cc = color.getContext('2d', { willReadFrequently: true });
    const mc = mask.getContext('2d', { willReadFrequently: true });
    if (!cc || !mc) { setFailed(true); return; }

    const draw = () => {
      if (stopped) return;
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth > 0) {
        const [cx,cy,cw,ch] = rects.color;
        const [mx,my,mw,mh] = rects.mask;
        cc.clearRect(0,0,W,H); mc.clearRect(0,0,W,H);
        cc.drawImage(video, cx*video.videoWidth, cy*video.videoHeight, cw*video.videoWidth, ch*video.videoHeight, 0,0,W,H);
        mc.drawImage(video, mx*video.videoWidth, my*video.videoHeight, mw*video.videoWidth, mh*video.videoHeight, 0,0,W,H);
        try {
          const pixels = cc.getImageData(0,0,W,H);
          const alpha = mc.getImageData(0,0,W,H).data;
          for (let i=0;i<pixels.data.length;i+=4) {
            const a = Math.max(0,Math.min(255,Math.round((alpha[i+1]-5)/0.96)));
            pixels.data[i+3] = a;
            pixels.data[i] = Math.round(pixels.data[i]*a/255);
            pixels.data[i+1] = Math.round(pixels.data[i+1]*a/255);
            pixels.data[i+2] = Math.round(pixels.data[i+2]*a/255);
          }
          ctx.clearRect(0,0,W,H);
          ctx.putImageData(pixels,0,0);
          if (!rendered) setRendered(true);
        } catch { setFailed(true); stopped = true; return; }
      }
      raf = requestAnimationFrame(draw);
    };
    const start = () => { video.play().catch(() => setFailed(true)); raf = requestAnimationFrame(draw); };
    const ended = () => onEnded?.();
    video.addEventListener('ended', ended);
    video.addEventListener('loadeddata', start);
    video.addEventListener('error', () => setFailed(true));
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) start();
    return () => { stopped = true; cancelAnimationFrame(raf); video.removeEventListener('loadeddata', start); video.removeEventListener('ended', ended); };
  }, [src, layout]);

  return <div className={className}>
    {poster && <img className="gift-alpha-poster" src={poster} alt="Gift"/>}
    <video ref={videoRef} src={src} muted autoPlay playsInline crossOrigin="anonymous" preload="auto" />
    <canvas ref={canvasRef} style={{ opacity: rendered && !failed ? 1 : 0 }}/>
    {failed && <span className="gift-alpha-fallback">🎁</span>}
  </div>;
}
