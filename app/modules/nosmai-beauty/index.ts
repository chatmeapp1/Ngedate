import { Platform } from 'react-native';

/** Beauty Nosmai Effects (native). Null di APK lama / selain Android. */
interface NosmaiBeautyNative {
  /** true bila APK memuat kunci lisensi Nosmai */
  isAvailable(): boolean;
  /** '' = berhasil; selain itu pesan kesalahan */
  start(front: boolean, width: number, height: number): string | boolean;
  stop(): void;
  status(): string;
  /** hapus blokir/hitungan crash */
  resetGuard(): void;
  /** jeda kirim frame ke Agora (ms); tidak ada di APK lama */
  pause?(ms: number): void;
  switchCamera(): void;
  toggleTorch(): boolean;
  setBeauty(smooth: number, white: number, blush: number, lip: number, thin: number, bigEye: number): void;
  /** gigi putih, lingkar mata, hidung kecil, dagu, rahang, tajam (semua 0..1) */
  /** daftar filter cloud proyek Nosmai (butuh internet) */
  filters(): Promise<{ id: string; name: string; thumb: string; downloaded: boolean }[]>;
  /** '' = berhasil */
  applyFilter(id: string): Promise<string>;
  clearFilter(): void;
  setExtra(teeth: number, circle: number, nose: number, chin: number, jaw: number, sharp: number): void;
}

let mod: NosmaiBeautyNative | null | undefined;
export function nosmaiBeauty(): NosmaiBeautyNative | null {
  if (mod !== undefined) return mod;
  mod = null;
  if (Platform.OS === 'android') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { requireOptionalNativeModule } = require('expo-modules-core');
      mod = (requireOptionalNativeModule('NosmaiBeauty') as NosmaiBeautyNative | null) ?? null;
    } catch {
      mod = null;
    }
  }
  return mod;
}
