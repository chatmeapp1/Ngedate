import { useSyncExternalStore } from 'react';

/** Pengaturan alat ruang live (menu ⋯ penonton). Berlaku selama app terbuka. */
export interface LiveTools {
  muted: boolean; // bisukan suara siaran
  saveData: boolean; // video kualitas rendah (hemat data)
  hd: boolean; // selalu kualitas tertinggi dari host (tidak turun saat animasi gift / PK)
  noNotify: boolean; // sembunyikan notifikasi masuk ruangan & papan Lucky
  giftFxOff: boolean; // matikan efek layar penuh gift (banner tetap)
  translate: boolean; // tampilkan tombol Terjemah di obrolan live
}

let state: LiveTools = { muted: false, saveData: false, hd: false, noNotify: false, giftFxOff: false, translate: false };
const listeners = new Set<() => void>();

export const getLiveTools = () => state;

export function setLiveTools(patch: Partial<LiveTools>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function useLiveTools(): LiveTools {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    () => state
  );
}
