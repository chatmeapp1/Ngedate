const { withAndroidManifest } = require('@expo/config-plugins');

/**
 * Amora tidak memakai berbagi layar. SDK Agora (full-screen-sharing) menambahkan izin
 * FOREGROUND_SERVICE_MEDIA_PROJECTION dan layanannya ke manifest, sehingga Google Play meminta
 * deklarasi layanan latar depan "proyeksi media". Keduanya dibuang di manifest akhir.
 */
const PERMISSION = 'android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION';
const SERVICE = 'io.agora.rtc2.extensions.MediaProjectionMgr$LocalScreenSharingService';

module.exports = function withoutScreenSharing(config) {
  return withAndroidManifest(config, (c) => {
    const m = c.modResults.manifest;
    m.$ = m.$ || {};
    m.$['xmlns:tools'] = 'http://schemas.android.com/tools';

    m['uses-permission'] = (m['uses-permission'] || []).filter((p) => p.$['android:name'] !== PERMISSION);
    m['uses-permission'].push({ $: { 'android:name': PERMISSION, 'tools:node': 'remove' } });

    const app = (m.application || [])[0];
    if (app) {
      app.service = (app.service || []).filter((s) => s.$['android:name'] !== SERVICE);
      app.service.push({ $: { 'android:name': SERVICE, 'tools:node': 'remove' } });
    }
    return c;
  });
};
