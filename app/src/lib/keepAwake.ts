import { useEffect } from 'react';

// Layar tetap menyala selama komponen aktif (live). Modul native dimuat aman agar APK lama tanpa modul ini tidak crash.
export function useKeepScreenOn(tag = 'live') {
  useEffect(() => {
    let k: any = null;
    try {
      k = require('expo-keep-awake');
      k.activateKeepAwakeAsync(tag)?.catch?.(() => {});
    } catch {
      k = null;
    }
    return () => {
      try {
        k?.deactivateKeepAwake(tag);
      } catch {}
    };
  }, [tag]);
}
