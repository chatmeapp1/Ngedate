export type MakeupStyle = 'makeup-natural' | 'makeup-peach' | 'makeup-pink' | 'makeup-glam';

type Point = { x: number; y: number; z?: number };
type LandmarkResult = { faceLandmarks?: Point[][] };

export type FaceFrameCrop = {
  sourceWidth: number;
  sourceHeight: number;
  cropX: number;
  cropY: number;
  cropWidth: number;
  cropHeight: number;
};

let landmarkerPromise: Promise<any> | null = null;

export function loadAmoraFaceLandmarker(): Promise<any> {
  if (!landmarkerPromise) {
    landmarkerPromise = (async () => {
      // Load MediaPipe as a browser ESM module so the native Android app and
      // the React Native native bundle do not acquire a Web-only dependency.
      const moduleUrl = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/+esm';
      // Keep the CDN import out of Metro's static dependency graph.
      // This file is .web.ts only; the browser resolves the ESM URL at runtime.
      const importFromCdn = new Function('url', 'return import(url)') as (url: string) => Promise<any>;
      const vision = await importFromCdn(moduleUrl);
      const wasmRoot = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm';
      const fileset = await vision.FilesetResolver.forVisionTasks(wasmRoot);
      const options = {
        baseOptions: {
          modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
        },
        runningMode: 'VIDEO',
        numFaces: 1,
        outputFaceBlendshapes: false,
        outputFacialTransformationMatrixes: false,
      } as const;
      try {
        return await vision.FaceLandmarker.createFromOptions(fileset, {
          ...options,
          baseOptions: { ...options.baseOptions, delegate: 'GPU' },
        });
      } catch {
        // Some Android browsers expose WebGL but cannot create a MediaPipe GPU
        // delegate. CPU fallback keeps the same single Agora camera pipeline.
        return vision.FaceLandmarker.createFromOptions(fileset, {
          ...options,
          baseOptions: { ...options.baseOptions, delegate: 'CPU' },
        });
      }
    })().catch((error) => {
      landmarkerPromise = null;
      throw error;
    });
  }
  return landmarkerPromise;
}

function point(landmarks: Point[], index: number, width: number, height: number, crop?: FaceFrameCrop) {
  const p = landmarks[index];
  if (!p) return null;
  // Face Landmarker reports normalized coordinates for the complete Agora frame.
  // The displayed/published canvas uses object-fit: cover, so map through the
  // exact center crop before mirroring to match the pixels in that canvas.
  if (crop && crop.cropWidth > 0 && crop.cropHeight > 0) {
    const sourceX = p.x * crop.sourceWidth;
    const sourceY = p.y * crop.sourceHeight;
    const visibleX = (sourceX - crop.cropX) / crop.cropWidth;
    const visibleY = (sourceY - crop.cropY) / crop.cropHeight;
    return { x: (1 - visibleX) * width, y: visibleY * height };
  }
  return { x: (1 - p.x) * width, y: p.y * height };
}

function polygon(
  ctx: CanvasRenderingContext2D,
  landmarks: Point[],
  indices: number[],
  width: number,
  height: number,
  color: string,
  blur = 0,
  crop?: FaceFrameCrop,
) {
  const points = indices.map((index) => point(landmarks, index, width, height, crop)).filter(Boolean) as {x:number;y:number}[];
  if (points.length < 3) return;
  ctx.save();
  ctx.beginPath();
  points.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
  ctx.closePath();
  ctx.fillStyle = color;
  if (blur) {
    ctx.shadowColor = color;
    ctx.shadowBlur = blur;
  }
  ctx.fill();
  ctx.restore();
}

function smoothPath(ctx: CanvasRenderingContext2D, points: {x:number;y:number}[], close = false, begin = true) {
  if (points.length < 2) return;
  if (begin) ctx.beginPath();
  ctx.moveTo((points[0].x + points[1].x) / 2, (points[0].y + points[1].y) / 2);
  for (let i = 1; i < points.length; i++) {
    const current = points[i];
    const next = points[(i + 1) % points.length];
    if (!close && i === points.length - 1) {
      ctx.lineTo(current.x, current.y);
    } else {
      ctx.quadraticCurveTo(current.x, current.y, (current.x + next.x) / 2, (current.y + next.y) / 2);
    }
  }
  if (close) ctx.closePath();
}

function strokePath(
  ctx: CanvasRenderingContext2D,
  landmarks: Point[],
  indices: number[],
  width: number,
  height: number,
  color: string,
  lineWidth: number,
  crop?: FaceFrameCrop,
) {
  const points = indices.map((index) => point(landmarks, index, width, height, crop)).filter(Boolean) as {x:number;y:number}[];
  if (points.length < 2) return;
  ctx.save();
  smoothPath(ctx, points);
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = color;
  ctx.shadowBlur = Math.max(2, lineWidth * 0.65);
  ctx.stroke();
  ctx.restore();
}

function drawLipColor(
  ctx: CanvasRenderingContext2D,
  landmarks: Point[],
  width: number,
  height: number,
  color: string,
  opacity: number,
  crop?: FaceFrameCrop,
) {
  const outerIds = [61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146];
  const innerIds = [78,95,88,178,87,14,317,402,318,324,308,415,310,311,312,13,82,81,80,191];
  const outer = outerIds.map(i => point(landmarks,i,width,height,crop)).filter(Boolean) as {x:number;y:number}[];
  const inner = innerIds.map(i => point(landmarks,i,width,height,crop)).filter(Boolean) as {x:number;y:number}[];
  if (outer.length < 8) return;
  ctx.save();
  smoothPath(ctx, outer, true);
  if (inner.length >= 8) {
    // Even-odd fill keeps the mouth opening natural instead of painting over teeth.
    smoothPath(ctx, inner, true, false);
    ctx.fillStyle = hexRgba(color, opacity);
    ctx.filter = 'blur(0.8px)';
    ctx.fill('evenodd');
  } else {
    ctx.fillStyle = hexRgba(color, opacity);
    ctx.filter = 'blur(0.8px)';
    ctx.fill();
  }
  // A restrained satin highlight gives the lips volume without a sticker-like shine.
  const upper = point(landmarks, 13, width, height, crop);
  const lower = point(landmarks, 14, width, height, crop);
  if (upper && lower) {
    const cx = (upper.x + lower.x) / 2;
    const cy = (upper.y + lower.y) / 2;
    const gloss = ctx.createRadialGradient(cx, cy - 1, 1, cx, cy, Math.max(5, width * 0.035));
    gloss.addColorStop(0, 'rgba(255,235,240,' + Math.min(0.2, opacity * 0.22) + ')');
    gloss.addColorStop(1, 'rgba(255,235,240,0)');
    ctx.beginPath();
    ctx.ellipse(cx, cy, Math.max(3, width * 0.018), Math.max(1.2, height * 0.003), 0, 0, Math.PI * 2);
    ctx.fillStyle = gloss;
    ctx.fill();
  }
  ctx.restore();
}

function drawSoftEyeshadow(
  ctx: CanvasRenderingContext2D,
  landmarks: Point[],
  width: number,
  height: number,
  upperIds: number[],
  browIds: number[],
  color: string,
  opacity: number,
  crop?: FaceFrameCrop,
) {
  const upper = upperIds.map(i => point(landmarks, i, width, height, crop)).filter(Boolean) as {x:number;y:number}[];
  const brow = browIds.map(i => point(landmarks, i, width, height, crop)).filter(Boolean) as {x:number;y:number}[];
  if (upper.length < 5 || brow.length < 3) return;
  const eyeCenter = upper.reduce((a,p) => ({x:a.x+p.x/upper.length,y:a.y+p.y/upper.length}), {x:0,y:0});
  const browCenter = brow.reduce((a,p) => ({x:a.x+p.x/brow.length,y:a.y+p.y/brow.length}), {x:0,y:0});
  let dx = browCenter.x - eyeCenter.x;
  let dy = browCenter.y - eyeCenter.y;
  const distance = Math.hypot(dx,dy) || 1;
  dx /= distance; dy /= distance;
  // Paint only the narrow upper-eyelid band, never the eyeball or lower lid.
  const band = Math.max(3, Math.min(height * 0.035, distance * 0.34));
  const outer = upper.map(p => ({x:p.x + dx * band,y:p.y + dy * band}));
  ctx.save();
  ctx.beginPath();
  const shape = [...upper, ...outer.reverse()];
  smoothPath(ctx, shape, true);
  const gradient = ctx.createLinearGradient(eyeCenter.x, eyeCenter.y, eyeCenter.x + dx * band, eyeCenter.y + dy * band);
  gradient.addColorStop(0, hexRgba(color, opacity * 0.78));
  gradient.addColorStop(1, hexRgba(color, opacity * 0.08));
  ctx.fillStyle = gradient;
  ctx.filter = 'blur(1.2px)';
  ctx.fill();
  ctx.restore();
}

export type MakeupKindWeb = 'lips' | 'blush' | 'contour' | 'shadow' | 'liner' | 'lash' | 'brow' | 'eyeball';
export type MakeupSettingsWeb = Partial<Record<MakeupKindWeb,{color:string;intensity:number}>>;

/** Draws independently adjustable makeup, anchored to MediaPipe face landmarks. */
export function drawFaceMakeup(
  ctx: CanvasRenderingContext2D,
  landmarks: Point[],
  width: number,
  height: number,
  settings: MakeupSettingsWeb,
  crop?: FaceFrameCrop,
) {
  const get = (kind: MakeupKindWeb) => settings[kind];
  const alpha = (kind: MakeupKindWeb, base: number) => Math.max(0, Math.min(1, (get(kind)?.intensity ?? 0) * base));
  const fill = (kind: MakeupKindWeb, indices: number[], base = 0.7) => {
    const item = get(kind); if (!item || alpha(kind, base) <= 0) return;
    polygon(ctx, landmarks, indices, width, height, hexRgba(item.color, alpha(kind, base)), kind === 'blush' ? 8 : 2, crop);
  };
  const line = (kind: MakeupKindWeb, indices: number[], baseWidth: number, baseAlpha = 0.85) => {
    const item = get(kind); if (!item || alpha(kind, baseAlpha) <= 0) return;
    strokePath(ctx, landmarks, indices, width, height, hexRgba(item.color, alpha(kind, baseAlpha)), Math.max(1, width * baseWidth * (0.45 + (get(kind)?.intensity ?? 0))), crop);
  };

  // Lipstick follows the full lip contour.
  const lip = get('lips');
  if (lip && lip.intensity > 0) {
    drawLipColor(ctx, landmarks, width, height, lip.color, alpha('lips', 0.42), crop);
  }
  // Blush is painted at cheek landmark regions, following head rotation.
  const cheek = (index: number) => {
    const item = get('blush'); if (!item) return;
    const p = point(landmarks,index,width,height,crop); if (!p) return;
    const radius = Math.max(7,width*0.043);
    const g = ctx.createRadialGradient(p.x,p.y,1,p.x,p.y,radius);
    g.addColorStop(0,hexRgba(item.color,alpha('blush',0.42)));
    g.addColorStop(1,hexRgba(item.color,0));
    ctx.save(); ctx.fillStyle=g; ctx.beginPath(); ctx.arc(p.x,p.y,radius,0,Math.PI*2); ctx.fill(); ctx.restore();
  };
  cheek(50); cheek(280);
  // Contour follows cheek/jaw-side landmarks.
  line('contour',[123,50,101,205,50],0.010,0.30);
  line('contour',[352,280,330,425,280],0.010,0.30);
  // Eyeshadow, eyeliner, lashes and brows each have their own independent controls.
  const shadow = get('shadow');
  if (shadow && shadow.intensity > 0) {
    const opacity = alpha('shadow', 0.34);
    drawSoftEyeshadow(ctx, landmarks, width, height,
      [33,246,161,160,159,158,157,173,133],
      [70,63,105,66,107], shadow.color, opacity, crop);
    drawSoftEyeshadow(ctx, landmarks, width, height,
      [362,466,388,387,386,385,384,398,263],
      [300,293,334,296,336], shadow.color, opacity, crop);
  }
  line('liner',[33,160,158,157,173,133],0.003,0.95);
  line('liner',[362,385,387,386,398,263],0.003,0.95);
  line('lash',[33,160,158,157,173,133],0.005,0.9);
  line('lash',[362,385,387,386,398,263],0.005,0.9);
  // Brows use a soft, low-opacity feathered stroke rather than a hard black polygon.
  const brow = get('brow');
  if (brow && brow.intensity > 0) {
    const opacity = alpha('brow', 0.52);
    const widthPx = Math.max(1.2, width * 0.0032 * (0.55 + brow.intensity * 0.55));
    const browPaths = [[70,63,105,66,107,55,65], [300,293,334,296,336,285,295]];
    browPaths.forEach(ids => {
      strokePath(ctx, landmarks, ids, width, height, hexRgba(brow.color, opacity * 0.42), widthPx * 2.2, crop);
      strokePath(ctx, landmarks, ids, width, height, hexRgba(brow.color, opacity), widthPx, crop);
    });
  }
  // Eye lens tint is clipped to the iris landmark circles.
  const iris = (indices:number[]) => {
    const item=get('eyeball'); if(!item) return;
    const pts=indices.map(i=>point(landmarks,i,width,height,crop)).filter(Boolean) as {x:number;y:number}[];
    if(!pts.length) return;
    const x=pts.reduce((a,p)=>a+p.x,0)/pts.length, y=pts.reduce((a,p)=>a+p.y,0)/pts.length;
    const r=Math.max(2,width*0.008);
    ctx.save(); ctx.globalAlpha=alpha('eyeball',0.45); ctx.fillStyle=item.color; ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.fill(); ctx.restore();
  };
  iris([468,469,470,471,472]); iris([473,474,475,476,477]);
}

function hexRgba(hex:string,a:number) {
  const raw=hex.replace('#','');
  const full=raw.length===3?raw.split('').map(x=>x+x).join(''):raw;
  const n=parseInt(full,16);
  if(!Number.isFinite(n)) return 'rgba(255,120,160,'+a+')';
  return 'rgba('+(n>>16)+','+((n>>8)&255)+','+(n&255)+','+a+')';
}

export function isMakeupStyle(value: string): value is MakeupStyle {
  return value === 'makeup-natural' || value === 'makeup-peach' || value === 'makeup-pink' || value === 'makeup-glam';
}
