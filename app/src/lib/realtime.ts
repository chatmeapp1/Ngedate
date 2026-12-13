import { io, type Socket } from 'socket.io-client';
import { api, getAccessToken, getServerUrl } from '@/lib/api';

/**
 * Koneksi realtime (socket.io) ke backend.
 * Event dari server: message:new, wallet:update, wa:unlocked, chat:refunded, chat:settled, typing
 */
let socket: Socket | null = null;
const CONNECT_EVENT = '__connect';
const listeners = new Map<string, Set<(payload: any) => void>>();

export function connectRealtime() {
  if (socket) {
    // Socket lama ada tapi terputus dan tidak menyambung sendiri (mis. token kedaluwarsa): sambungkan lagi
    if (!socket.connected && !socket.active) socket.connect();
    return;
  }
  const url = getServerUrl();
  if (!url || !getAccessToken()) return;

  socket = io(url, {
    transports: ['websocket'],
    // Fungsi: token terbaru dipakai setiap kali menyambung ulang
    auth: (cb) => cb({ token: getAccessToken() }),
    reconnectionDelayMax: 10_000,
  });

  // Setiap (re)connect: layar memuat ulang data terbaru, karena pesan yang datang saat terputus tidak terkirim lewat socket
  socket.on('connect', () => {
    listeners.get(CONNECT_EVENT)?.forEach((fn) => fn(undefined));
  });

  // Penjaga koneksi: socket bisa terlihat tersambung padahal macet (sinyal buruk, upload video host penuh) sehingga pesan
  // baru datang belakangan. Server yang mendukung mengirim rt:hello; app lalu mengirim detak tiap 4 detik dan
  // menyambung ulang bila 2 detak berturut-turut tidak dijawab (sambung ulang memuat ulang obrolan yang terlewat).
  socket.on('rt:hello', () => startWatchdog());
  socket.on('disconnect', () => stopWatchdog());

  socket.on('connect_error', async (err) => {
    if (err.message === 'UNAUTHORIZED') {
      // Token kedaluwarsa: panggil API supaya token diperbarui, lalu sambung lagi
      await api.get('/api/me').catch(() => {});
      setTimeout(() => {
        if (socket && !socket.connected) socket.connect();
      }, 1500);
    }
  });

  socket.onAny((event: string, payload: unknown) => {
    listeners.get(event)?.forEach((fn) => fn(payload));
  });
}

let watchdog: ReturnType<typeof setInterval> | null = null;
let missed = 0;
function stopWatchdog() {
  if (watchdog) clearInterval(watchdog);
  watchdog = null;
  missed = 0;
}
function startWatchdog() {
  stopWatchdog();
  watchdog = setInterval(() => {
    const s = socket;
    if (!s || !s.connected) return;
    s.timeout(3000).emit('rt:ping', (err: Error | null) => {
      if (!err) {
        missed = 0;
        return;
      }
      missed += 1;
      if (missed >= 2 && socket === s) {
        stopWatchdog();
        s.disconnect();
        s.connect();
      }
    });
  }, 4000);
}

export function disconnectRealtime() {
  stopWatchdog();
  socket?.disconnect();
  socket = null;
}

export function onRealtime<T = any>(event: string, fn: (payload: T) => void) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event)!.add(fn);
  return () => {
    listeners.get(event)?.delete(fn);
  };
}

/** Dipanggil setiap kali socket tersambung (termasuk menyambung ulang). */
export function onRealtimeConnect(fn: () => void) {
  return onRealtime(CONNECT_EVENT, fn);
}

export function isRealtimeConnected() {
  return !!socket?.connected;
}

export function emitRealtime(event: string, payload: unknown, ack?: (res: any) => void) {
  if (ack) socket?.emit(event, payload, ack);
  else socket?.emit(event, payload);
}
