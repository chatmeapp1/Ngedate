const { withAppBuildGradle } = require('@expo/config-plugins');

/**
 * Library pemancar live membawa VLC (libvlc-all) yang besar untuk semua arsitektur CPU.
 * Batasi APK ke arm64-v8a dan armeabi-v7a (hampir semua HP Android) supaya ukurannya tidak membengkak.
 */
module.exports = function withAbiFilters(config) {
  return withAppBuildGradle(config, (c) => {
    if (!c.modResults.contents.includes('abiFilters')) {
      c.modResults.contents = c.modResults.contents.replace(
        /defaultConfig\s*\{/,
        'defaultConfig {\n        ndk { abiFilters "arm64-v8a", "armeabi-v7a" }'
      );
    }
    return c;
  });
};
