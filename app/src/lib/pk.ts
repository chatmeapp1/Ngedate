import type { ImageSource } from 'expo-image';

export interface PkSide {
  streamId: number;
  hostId: number;
  name: string;
  avatarUrl: string | null;
  score: number;
  top: { id: number; name: string; avatarUrl: string | null; coins: number }[];
  /** token untuk menonton channel lawan (hanya di detail siaran, saat PK aktif) */
  agora?: { appId: string; channel: string; uid: number; token: string | null };
  /** token untuk menonton room lawan (provider livekit) */
  livekit?: { url: string; room: string; identity: string; token: string | null };
}

/** Keadaan PK dari sudut pandang sebuah room: left = room itu sendiri, right = lawan. */
export interface PkState {
  id: number;
  status: 'invited' | 'active' | 'ended';
  endsAt: string | null;
  serverNow: string;
  seconds: number;
  left: PkSide;
  right: PkSide;
  result: 'win' | 'lose' | 'draw' | null;
  /** lama hadiah bingkai Juara PK (jam) untuk pemenang, 0 = tanpa hadiah */
  rewardHours?: number;
  assets?: Record<string, string>;
}

export interface PkInvites {
  incoming: { id: number; from: { hostId: number; name: string; avatarUrl: string | null }; expiresAt: string } | null;
  outgoing: { id: number; to: { hostId: number; name: string; avatarUrl: string | null }; expiresAt: string } | null;
}

export interface PkCandidate {
  hostId: number;
  liveId: number;
  name: string;
  avatarUrl: string | null;
  title: string;
  viewers: number;
}

export type PkSlot = 'frame' | 'vs' | 'win' | 'lose' | 'draw' | 'start' | 'crown' | 'bar' | 'mvp' | 'n3' | 'n2' | 'n1';

/* eslint-disable @typescript-eslint/no-require-imports */
const BUNDLED: Record<PkSlot, ImageSource> = {
  frame: require('../../assets/pk/frame.webp'),
  vs: require('../../assets/pk/vs.webp'),
  win: require('../../assets/pk/win.webp'),
  lose: require('../../assets/pk/lose.webp'),
  draw: require('../../assets/pk/draw.webp'),
  start: require('../../assets/pk/start.webp'),
  crown: require('../../assets/pk/crown.webp'),
  bar: require('../../assets/pk/bar.webp'),
  mvp: require('../../assets/pk/mvp.webp'),
  n3: require('../../assets/pk/n3.webp'),
  n2: require('../../assets/pk/n2.webp'),
  n1: require('../../assets/pk/n1.webp'),
};
/* eslint-enable @typescript-eslint/no-require-imports */

/** Gambar PK: yang diunggah admin bila ada, selain itu bawaan app. */
export const pkImage = (assets: Record<string, string> | undefined, k: PkSlot): ImageSource => (assets?.[k] ? { uri: assets[k] } : BUNDLED[k]);

const FW = 1024; // lebar acuan untuk skala (k)

/** Tata letak gaya TikTok: bar skor tipis di atas, dua video berdampingan penuh lebar, pendukung teratas di bawahnya. */
export const PK_BAR = 22; // tinggi bar skor
export const PK_SUP = 40; // tinggi baris pendukung di bawah video
export function pkLayout(width: number, clipTop: number) {
  const k = width / FW;
  const holeY = clipTop + PK_BAR;
  const holeH = Math.round(width * 0.95);
  const bottom = holeY + holeH + PK_SUP;
  const half = { top: holeY, width: width / 2, height: holeH };
  return {
    k,
    top: clipTop,
    clip: { left: 0, top: clipTop, width, height: bottom - clipTop },
    left: { left: 0, ...half },
    right: { left: width / 2, ...half },
    vLeft: { left: 0, ...half },
    vRight: { left: width / 2, ...half },
    hole: { left: 0, top: holeY, width, height: holeH },
    /** bawah baris pendukung; di bawahnya bebas */
    bottom,
  };
}

export const pkClock = (sec: number) => {
  const s = Math.max(0, Math.ceil(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
