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

// Ukuran bingkai bawaan 1024x1536; lubang video x 60..963, y 551..1331 (dalam piksel bingkai)
const FW = 1024;
const FH = 1536;
/** tinggi (px desain) bagian atas bingkai yang dipotong */
export const PK_CUT = 336;
const HOLE = { x: 60, y: 551, w: 903, h: 780 };

/** Posisi bingkai dan dua video (kiri/kanan) untuk lebar layar tertentu. */
export function pkLayout(width: number, clipTop: number) {
  const k = width / FW;
  // Bagian atas bingkai (logo PK + sayap) dipotong; yang tampil mulai dari kotak skor
  const top = clipTop - PK_CUT * k;
  const holeX = HOLE.x * k;
  const holeY = top + HOLE.y * k;
  const holeW = HOLE.w * k;
  const holeH = HOLE.h * k;
  return {
    k,
    top,
    frame: { left: 0, top, width, height: FH * k },
    /** area tampil bingkai setelah bagian atas dipotong */
    clip: { left: 0, top: clipTop, width, height: (1480 - PK_CUT) * k },
    left: { left: holeX, top: holeY, width: holeW / 2, height: holeH },
    right: { left: holeX + holeW / 2, top: holeY, width: holeW / 2, height: holeH },
    /** area video (sedikit lebih tinggi dari lubang; sisanya tertutup bingkai) supaya tidak ada celah di sudut bawah */
    vLeft: { left: holeX, top: top + 505 * k, width: holeW / 2, height: 865 * k },
    vRight: { left: holeX + holeW / 2, top: top + 505 * k, width: holeW / 2, height: 865 * k },
    hole: { left: holeX, top: holeY, width: holeW, height: holeH },
    /** tinggi yang tampak dari bingkai (di bawahnya bebas) */
    bottom: top + 1480 * k,
  };
}

export const pkClock = (sec: number) => {
  const s = Math.max(0, Math.ceil(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
