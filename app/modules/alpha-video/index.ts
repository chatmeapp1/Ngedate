import type { ComponentType } from 'react';
import { Platform, type ViewProps } from 'react-native';
import { requireNativeViewManager, requireOptionalNativeModule } from 'expo-modules-core';

export type AlphaLayout = string;
export interface AlphaVideoProps extends ViewProps {
  /** uri video dua sisi (https://, file://) */
  source: string;
  /** half = warna kiri + mask kanan; half-r = mask kiri + warna kanan; vap:cx,cy,cw,ch,mx,my,mw,mh */
  layout: AlphaLayout;
  muted?: boolean;
  onReady?: (e: { nativeEvent: { duration: number; width?: number; height?: number } }) => void;
  onEnd?: () => void;
  onError?: (e: { nativeEvent: { message: string } }) => void;
}

let view: ComponentType<AlphaVideoProps> | null | undefined;

/** Pemutar video alpha native; null di APK lama / selain Android. */
export function alphaVideoView(): ComponentType<AlphaVideoProps> | null {
  if (view !== undefined) return view;
  view = null;
  try {
    if (Platform.OS === 'android' && requireOptionalNativeModule('AlphaVideo')) view = requireNativeViewManager<AlphaVideoProps>('AlphaVideo');
  } catch {
    view = null;
  }
  return view;
}
