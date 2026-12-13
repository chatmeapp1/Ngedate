import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { requireOptionalNativeModule } from 'expo-modules-core';

// Modul native baru: APK lama (tanpa modul ini) yang menerima update OTA tidak boleh crash, jadi dimuat hanya bila tersedia.
const available = !!requireOptionalNativeModule('ExpoScreenCapture');
const sc: typeof import('expo-screen-capture') | null = available ? require('expo-screen-capture') : null;

/**
 * Blokir screenshot & rekam layar selama layar ini terbuka (Android FLAG_SECURE; ikut berlaku di Modal di layar ini).
 * Hanya untuk akun pengguna biasa: host dan admin tetap bisa screenshot.
 */
export function useNoCapture(active: boolean, key: string) {
  useFocusEffect(
    useCallback(() => {
      if (!active || !sc) return;
      sc.preventScreenCaptureAsync(key).catch(() => {});
      return () => {
        sc.allowScreenCaptureAsync(key).catch(() => {});
      };
    }, [active, key])
  );
}
