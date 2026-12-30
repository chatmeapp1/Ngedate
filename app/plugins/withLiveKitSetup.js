const { withMainApplication } = require('@expo/config-plugins');

/**
 * LiveKit (WebRTC) di Android: LiveKitReactNative.setup() harus dipanggil paling awal di MainApplication.onCreate.
 * Jenis audio "media": penonton bisa mengecilkan suara sampai 0 dan suara keluar dari speaker seperti video biasa.
 */
module.exports = function withLiveKitSetup(config) {
  return withMainApplication(config, (c) => {
    let src = c.modResults.contents;
    if (src.includes('LiveKitReactNative.setup')) return c;
    const imports = 'import com.livekit.reactnative.LiveKitReactNative\nimport com.livekit.reactnative.audio.AudioType\n';
    src = src.replace(/^(package [^\n]+\n)/, `$1\n${imports}`);
    const re = /(override fun onCreate\(\)\s*\{\s*\n)/;
    if (!re.test(src)) throw new Error('withLiveKitSetup: onCreate() tidak ditemukan di MainApplication');
    src = src.replace(re, `$1    LiveKitReactNative.setup(this, AudioType.MediaAudioType())\n`);
    c.modResults.contents = src;
    return c;
  });
};
