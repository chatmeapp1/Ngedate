import { Platform } from 'react-native';

/** Beauty Tencent Effect (native). Null di APK lama / selain Android. */
export interface TencentBeautyNative {
  /** true bila APK memuat kunci lisensi Tencent Effect */
  isAvailable(): boolean;
  /** '' = berhasil; selain itu pesan kesalahan */
  start(front: boolean, width: number, height: number): string | boolean;
  stop(): void;
  status(): string;
  resetGuard(): void;
  pause?(ms: number): void;
  switchCamera(): void;
  toggleTorch(): boolean;
  setBeauty(smooth: number, white: number, blush: number, lip: number, thin: number, bigEye: number): void;
  setExtra(teeth: number, circle: number, nose: number, chin: number, jaw: number, sharp: number): void;
  filters(): Promise<{ id: string; name: string; thumb: string; downloaded: boolean }[]>;
  applyFilter(id: string): Promise<string>;
  clearFilter(): void;
  /** koreksi arah gambar: flip = balik vertikal, mirror = cermin */
  setTuning?(flip: boolean, mirror: boolean): void;
  /** Mode filter Agora (kamera dipegang Agora): '' = siap */
  startExt?(): string;
  extRegisterDirect?(): number;
  extNames?(): string[];
  setExtTuning?(flip: boolean, rotOffset: number): void;
  setExtBypass?(bypass: boolean): void;
  /** Mode LiveKit (kamera dipegang LiveKit): '' = siap; lalu pasang efek lkEffectName() di track kamera */
  startLk?(): string;
  lkEffectName?(): string;
  /** Make-up Tencent: kind = lips|blush|contour|shadow|liner|lash|brow|eyeball, style = berkas gambar SDK ('' = mati), value 0..1 */
  setMakeup?(kind: string, style: string, value: number): void;
}

let mod: TencentBeautyNative | null | undefined;
export function tencentBeauty(): TencentBeautyNative | null {
  if (mod !== undefined) return mod;
  mod = null;
  if (Platform.OS === 'android') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { requireOptionalNativeModule } = require('expo-modules-core');
      mod = (requireOptionalNativeModule('TencentBeauty') as TencentBeautyNative | null) ?? null;
    } catch {
      mod = null;
    }
  }
  return mod;
}
