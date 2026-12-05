import { StyleSheet, type StyleProp, type TextStyle } from 'react-native';
import { storage } from '@/lib/storage';

/** Huruf Poppins untuk seluruh app (menggantikan Roboto bawaan Android). Android tidak memetakan fontWeight ke huruf kustom, jadi tiap bobot punya file sendiri. */
export const FONT_FILES = {
  'Poppins-Light': require('../../assets/fonts/Poppins-Light.ttf'),
  'Poppins-Regular': require('../../assets/fonts/Poppins-Regular.ttf'),
  'Poppins-Medium': require('../../assets/fonts/Poppins-Medium.ttf'),
  'Poppins-SemiBold': require('../../assets/fonts/Poppins-SemiBold.ttf'),
  'Poppins-Bold': require('../../assets/fonts/Poppins-Bold.ttf'),
  'Poppins-ExtraBold': require('../../assets/fonts/Poppins-ExtraBold.ttf'),
};

function familyFor(weight: TextStyle['fontWeight']): string {
  switch (String(weight ?? '400')) {
    case '100':
    case '200':
    case '300':
      return 'Poppins-Light';
    case '500':
      return 'Poppins-Medium';
    case '600':
      return 'Poppins-SemiBold';
    case '700':
    case 'bold':
      return 'Poppins-Bold';
    case '800':
    case '900':
      return 'Poppins-ExtraBold';
    default:
      return 'Poppins-Regular';
  }
}

// Poppins ±12% lebih lebar dari Roboto. Ukuran diperkecil sedikit supaya teks tidak terpotong / turun baris di tempat yang sempit.
const SCALE = 0.9;
const px = (n: number) => Math.round(n * SCALE * 2) / 2;

// Saklar di Pengaturan ("Font Poppins"); bawaannya mati sampai tampilannya dipastikan rapi
const KEY = 'amora.font.poppins';
let enabled = false;
const listeners = new Set<(on: boolean) => void>();
export const poppinsOn = () => enabled;
export async function loadFontPref(): Promise<boolean> {
  enabled = (await storage.get(KEY).catch(() => null)) === '1';
  return enabled;
}
export function setFontPref(on: boolean) {
  enabled = on;
  storage.set(KEY, on ? '1' : '0').catch(() => {});
  listeners.forEach((l) => l(on));
}
export function onFontPrefChange(fn: (on: boolean) => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Tambahkan huruf Poppins sesuai fontWeight pada style (kecuali style sudah menentukan fontFamily sendiri). */
export function withFont(style: StyleProp<TextStyle>): StyleProp<TextStyle> {
  if (!enabled) return style;
  const flat = StyleSheet.flatten(style) || {};
  if (flat.fontFamily) return style;
  return [
    style,
    {
      fontFamily: familyFor(flat.fontWeight),
      fontWeight: undefined,
      fontSize: px(flat.fontSize ?? 14),
      ...(flat.lineHeight ? { lineHeight: px(flat.lineHeight) } : null),
      ...(flat.letterSpacing ? { letterSpacing: flat.letterSpacing * SCALE } : null),
    },
  ];
}
