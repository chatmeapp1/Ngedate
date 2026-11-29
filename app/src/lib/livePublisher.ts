import { useRef } from 'react';
import { Platform } from 'react-native';

/**
 * Pemancar kamera (RTMP) di dalam app, lewat library expo-live-stream (Android: RootEncoder).
 * Butuh modul native yang baru ada di APK terbaru. Pada APK lama / web, NativeLive = null dan layar host
 * memakai pratinjau kamera biasa + alamat RTMP manual (jalur lama), tanpa error.
 */
type NativeLib = typeof import('expo-live-stream');

function load(): NativeLib | null {
  if (Platform.OS !== 'android') return null;
  try {
    // Modul native terdaftar lewat Expo Modules; belum ada di APK lama
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const core = require('expo-modules-core');
    if (!core.requireOptionalNativeModule?.('ExpoLiveStream')) return null;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-live-stream') as NativeLib;
  } catch {
    return null;
  }
}

export const NativeLive = load();
export const hasNativePublisher = !!NativeLive;

type Publisher = ReturnType<NativeLib['useLiveStream']>;

// Pengganti tanpa efek bila modul native tidak ada (bentuknya sama dengan hook aslinya)
function useInertPublisher(): Publisher {
  const ref = useRef(null);
  const noop = () => {};
  return {
    ref,
    state: 'idle',
    error: null,
    isStreaming: false,
    isConnecting: false,
    isReconnecting: false,
    reconnectAttempt: 0,
    statistics: { bitrate: 0, bitrateFormatted: '0', duration: 0, durationFormatted: '00:00:00', totalBytesSent: 0 },
    start: noop,
    stop: noop,
    switchCamera: noop,
    toggleFlash: noop,
    toggleMute: noop,
    clearError: noop,
    handleStreamStateChanged: noop,
    handleConnectionFailed: noop,
    handleConnectionSuccess: noop,
    handleDisconnect: noop,
    handleBitrateUpdate: noop,
  } as unknown as Publisher;
}

/** Hook pemancar: asli bila modul native tersedia (dipilih sekali saat app mulai), kalau tidak pengganti tanpa efek. */
export const useLivePublisher: () => Publisher = NativeLive
  ? () =>
      NativeLive.useLiveStream({
        autoStopOnUnmount: true,
        reconnect: { enabled: true, maxRetries: 8, initialDelay: 1500, maxDelay: 10000 },
      })
  : useInertPublisher;
