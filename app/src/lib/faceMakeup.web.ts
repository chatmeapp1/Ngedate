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
  ctx.beginPath();
  points.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = color;
  ctx.shadowBlur = 2;
  ctx.stroke();
  ctx.restore();
}

/** Draws lightweight, landmark-anchored makeup on the already mirrored Agora frame. */
export function drawFaceMakeup(
  ctx: CanvasRenderingContext2D,
  landmarks: Point[],
  width: number,
  height: number,
  style: MakeupStyle,
  crop?: FaceFrameCrop,
) {
  const palette = {
    'makeup-natural': { blush: 'rgba(236,116,145,0.20)', shadow: 'rgba(174,119,151,0.16)', liner: 'rgba(65,43,61,0.72)', lip: 'rgba(190,91,116,0.72)', gloss: 'rgba(255,220,224,0.22)' },
    'makeup-peach': { blush: 'rgba(255,139,99,0.25)', shadow: 'rgba(202,139,112,0.20)', liner: 'rgba(75,48,38,0.78)', lip: 'rgba(235,111,91,0.82)', gloss: 'rgba(255,224,197,0.24)' },
    'makeup-pink': { blush: 'rgba(255,91,163,0.28)', shadow: 'rgba(190,116,177,0.25)', liner: 'rgba(54,34,61,0.86)', lip: 'rgba(225,53,132,0.86)', gloss: 'rgba(255,215,235,0.28)' },
    'makeup-glam': { blush: 'rgba(205,91,130,0.28)', shadow: 'rgba(110,74,117,0.34)', liner: 'rgba(28,20,34,0.95)', lip: 'rgba(166,31,70,0.92)', gloss: 'rgba(255,210,220,0.25)' },
  }[style];

  // Soft eye-shadow patches anchored to the upper/lower eyelid contours.
  polygon(ctx, landmarks, [33, 160, 158, 157, 173, 133, 155, 154, 145, 144], width, height, palette.shadow, 5, crop);
  polygon(ctx, landmarks, [362, 385, 387, 386, 398, 263, 373, 374, 380, 381], width, height, palette.shadow, 5, crop);

  // Blush follows the cheek area rather than using fixed screen coordinates.
  const cheek = (index: number) => {
    const p = point(landmarks, index, width, height, crop);
    if (!p) return;
    const radius = Math.max(8, width * 0.045);
    const gradient = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, radius);
    gradient.addColorStop(0, palette.blush);
    gradient.addColorStop(1, 'rgba(255,120,160,0)');
    ctx.save();
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };
  cheek(50);
  cheek(280);

  // Lip color follows the outer lip contour; the central highlight adds a soft gloss.
  polygon(ctx, landmarks, [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146], width, height, palette.lip, 1, crop);
  strokePath(ctx, landmarks, [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308], width, height, palette.gloss, Math.max(1, width * 0.002), crop);

  // Fine eyeliner follows each upper lash line.
  const eyeLine = Math.max(1.1, width * 0.0025);
  strokePath(ctx, landmarks, [33, 160, 158, 157, 173, 133], width, height, palette.liner, eyeLine, crop);
  strokePath(ctx, landmarks, [362, 385, 387, 386, 398, 263], width, height, palette.liner, eyeLine, crop);

  // Glam gets a slightly stronger cheek contour and liner, but stays translucent.
  if (style === 'makeup-glam') {
    strokePath(ctx, landmarks, [123, 50, 101], width, height, 'rgba(105,65,77,0.20)', Math.max(3, width * 0.012), crop);
    strokePath(ctx, landmarks, [330, 280, 329], width, height, 'rgba(105,65,77,0.20)', Math.max(3, width * 0.012), crop);
  }
}

export function isMakeupStyle(value: string): value is MakeupStyle {
  return value === 'makeup-natural' || value === 'makeup-peach' || value === 'makeup-pink' || value === 'makeup-glam';
}
