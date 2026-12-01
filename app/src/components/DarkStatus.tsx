import { useFocusEffect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useState } from 'react';
import { usePalette } from '@/lib/palette';

/** Ikon bar status putih selama layar tab ini terlihat dan bertema gelap (kembali ke bawaan saat pindah). */
export function DarkStatus() {
  const [focused, setFocused] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, [])
  );
  return focused && usePalette().dark ? <StatusBar style="light" /> : null;
}
