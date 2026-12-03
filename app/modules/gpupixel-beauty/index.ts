import { Platform } from 'react-native';

/** Beauty GPUPixel (native). Null di APK lama / selain Android. */
interface GpuBeautyNative {
  isAvailable(): boolean;
  /** '' = berhasil; selain itu pesan kesalahan (APK lama mengembalikan boolean) */
  start(front: boolean, width: number, height: number): string | boolean;
  stop(): void;
  status(): string;
  switchCamera(): void;
  toggleTorch(): boolean;
  setBeauty(smooth: number, white: number, blush: number, lip: number, thin: number, bigEye: number): void;
}

let mod: GpuBeautyNative | null | undefined;
export function gpuBeauty(): GpuBeautyNative | null {
  if (mod !== undefined) return mod;
  mod = null;
  if (Platform.OS === 'android') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { requireOptionalNativeModule } = require('expo-modules-core');
      mod = (requireOptionalNativeModule('GpuBeauty') as GpuBeautyNative | null) ?? null;
    } catch {
      mod = null;
    }
  }
  return mod;
}
