const fs = require('fs');
const path = require('path');

// Notifikasi push Android butuh google-services.json dari Firebase (letakkan di folder app/).
// Tanpa file itu, aplikasi tetap dibangun normal; hanya notifikasi saat aplikasi tertutup yang tidak aktif.
//
// STORE=play: versi Google Play Store (build AAB). Memakai kanal OTA "play" (bundle dengan EXPO_PUBLIC_STORE=play,
// tanpa game/Lucky/top up di luar Google), versionCode dari PLAY_VERSION_CODE, dan ditandatangani upload key.
module.exports = ({ config }) => {
  const file = path.join(__dirname, 'google-services.json');
  if (fs.existsSync(file)) {
    config.android = { ...config.android, googleServicesFile: './google-services.json' };
  }
  if (process.env.STORE === 'play') {
    const vc = Number(process.env.PLAY_VERSION_CODE);
    config.android = { ...config.android, ...(vc > 0 ? { versionCode: vc } : {}) };
    config.updates = { ...config.updates, requestHeaders: { ...(config.updates && config.updates.requestHeaders), 'expo-channel-name': 'play' } };
    config.plugins = [...(config.plugins || []), './plugins/withPlaySigning'];
  }
  return config;
};
