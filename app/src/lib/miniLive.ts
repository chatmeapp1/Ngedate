import { useSyncExternalStore } from 'react';

/** Jendela live kecil (mini) yang tetap tampil saat penonton menjelajah app. null = tidak ada. */
export interface MiniLive {
  liveId: number;
  hostId: number;
  name: string;
  avatar: string | null;
}

let state: MiniLive | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export const getMiniLive = () => state;
export function openMiniLive(m: MiniLive) {
  state = m;
  emit();
}
export function closeMiniLive() {
  if (!state) return;
  state = null;
  emit();
}
export function useMiniLive(): MiniLive | null {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
    () => state
  );
}
