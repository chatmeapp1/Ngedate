import { useMemo } from 'react';
import { useAuth } from '@/context/auth';
import { colors, gradients } from '@/lib/theme';

type Gradient = readonly [string, string, ...string[]];

/** Palet warna layar: terang atau ungu gelap. Kuncinya sama dengan `colors`. */
export type Palette = typeof colors & { dark: boolean; header: Gradient; chipBg: string; tabOnBg: string };

export const lightPalette: Palette = { ...colors, dark: false, header: gradients.header, chipBg: '#F1EEF6', tabOnBg: '#E9DDFF' };

export const darkPalette: Palette = {
  bg: '#140B2A',
  surface: '#1C1238',
  surfaceAlt: '#261B4A',
  border: 'rgba(255,255,255,0.10)',
  text: '#FFFFFF',
  textSub: '#CFC3F0',
  textDim: '#9B8BC9',
  primary: '#A78BFA',
  primaryDark: '#8B5CF6',
  pink: '#F472B6',
  coral: '#FB7185',
  gold: '#F5B301',
  online: '#22C55E',
  danger: '#F87171',
  white: '#FFFFFF',
  overlay: 'rgba(0, 0, 0, 0.6)',
  dark: true,
  header: ['#3A1478', '#24104F', '#140B2A'],
  chipBg: 'rgba(255,255,255,0.10)',
  tabOnBg: 'rgba(167,139,250,0.28)',
};

/** Semua akun (pengguna dan host) memakai tema ungu gelap. Palet terang disimpan untuk layar yang belum login. */
export function usePalette(): Palette {
  const { user } = useAuth();
  return useMemo(() => (user ? darkPalette : lightPalette), [user]);
}
