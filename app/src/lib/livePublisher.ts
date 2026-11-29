import { useRef } from 'react';

/**
 * Pemancar RTMP bawaan app (library expo-live-stream) sudah DIHAPUS dari APK untuk memperkecil ukuran
 * (library itu membawa pemutar VLC yang besar). Siaran dari kamera app kini lewat Agora (lib/agoraLive.tsx).
 * Untuk penyedia MediaMTX, host menyiarkan lewat aplikasi RTMP (OBS/Larix) memakai alamat dan kunci dari layar host.
 * File ini tetap ada supaya layar host tidak perlu diubah: selalu "tidak tersedia" dan tanpa efek.
 */
export const NativeLive: any = null;
export const hasNativePublisher = false;

type Publisher = {
  ref: React.MutableRefObject<null>;
  isStreaming: boolean;
  isConnecting: boolean;
  isReconnecting: boolean;
  start: (url?: string) => void;
  stop: () => void;
  switchCamera: () => void;
  toggleMute: () => void;
  handleStreamStateChanged: () => void;
  handleConnectionFailed: () => void;
  handleConnectionSuccess: () => void;
  handleDisconnect: () => void;
  handleBitrateUpdate: () => void;
};

export function useLivePublisher(): Publisher {
  const ref = useRef(null);
  const noop = () => {};
  return {
    ref,
    isStreaming: false,
    isConnecting: false,
    isReconnecting: false,
    start: noop,
    stop: noop,
    switchCamera: noop,
    toggleMute: noop,
    handleStreamStateChanged: noop,
    handleConnectionFailed: noop,
    handleConnectionSuccess: noop,
    handleDisconnect: noop,
    handleBitrateUpdate: noop,
  };
}
