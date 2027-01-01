const { withAppBuildGradle } = require('@expo/config-plugins');

/**
 * Versi Play Store: build release ditandatangani dengan upload key (keystore) dari environment build, bukan debug key.
 * Variabel (diisi workflow "Build AAB (Play Store)" dari GitHub Secrets):
 *   AMORA_UPLOAD_STORE_FILE, AMORA_UPLOAD_STORE_PASSWORD, AMORA_UPLOAD_KEY_ALIAS, AMORA_UPLOAD_KEY_PASSWORD
 * Tanpa variabel itu build tetap jadi (ditandatangani debug key) tapi tidak bisa diunggah ke Play Console.
 */
module.exports = function withPlaySigning(config) {
  return withAppBuildGradle(config, (c) => {
    let g = c.modResults.contents;
    if (g.includes('AMORA_UPLOAD_STORE_FILE')) return c;
    const release = `
        release {
            if (System.getenv("AMORA_UPLOAD_STORE_FILE")) {
                storeFile file(System.getenv("AMORA_UPLOAD_STORE_FILE"))
                storePassword System.getenv("AMORA_UPLOAD_STORE_PASSWORD")
                keyAlias System.getenv("AMORA_UPLOAD_KEY_ALIAS")
                keyPassword System.getenv("AMORA_UPLOAD_KEY_PASSWORD")
            }
        }`;
    if (!/signingConfigs\s*\{/.test(g)) throw new Error('withPlaySigning: blok signingConfigs tidak ditemukan');
    g = g.replace(/signingConfigs\s*\{/, (m) => m + release);
    const needle = 'signingConfig signingConfigs.debug';
    const last = g.lastIndexOf(needle);
    if (last < 0 || last === g.indexOf(needle)) throw new Error('withPlaySigning: signingConfig release tidak ditemukan');
    g = g.slice(0, last) + 'signingConfig(System.getenv("AMORA_UPLOAD_STORE_FILE") ? signingConfigs.release : signingConfigs.debug)' + g.slice(last + needle.length);
    c.modResults.contents = g;
    return c;
  });
};
