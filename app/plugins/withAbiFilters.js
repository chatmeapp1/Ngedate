const { withAppBuildGradle } = require('@expo/config-plugins');

/**
 * Perkecil APK: hanya arsitektur arm64-v8a (hampir semua HP Android sekarang) dan buang modul tambahan
 * Agora yang tidak dipakai (segmentasi, peredam bising AI, dll; efek kecantikan libagora_clear_vision_extension tetap dipakai). Siaran live hanya butuh inti SDK.
 */
const AGORA_EXTENSIONS = [
  'libagora_ai_echo_cancellation_extension.so',
  'libagora_ai_echo_cancellation_ll_extension.so',
  'libagora_ai_noise_suppression_extension.so',
  'libagora_ai_noise_suppression_ll_extension.so',
  'libagora_audio_beauty_extension.so',
  'libagora_content_inspect_extension.so',
  'libagora_face_capture_extension.so',
  'libagora_face_detection_extension.so',
  'libagora_lip_sync_extension.so',
  'libagora_pvc_extension.so',
  'libagora_segmentation_extension.so',
  'libagora_spatial_audio_extension.so',
  'libagora_super_resolution_extension.so',
  'libagora_udrm3_extension.so',
  'libagora_drm_loader_extension.so',
  'libagora_video_av1_decoder_extension.so',
  'libagora_video_av1_encoder_extension.so',
  'libagora_screen_capture_extension.so',
];

module.exports = function withAbiFilters(config) {
  return withAppBuildGradle(config, (c) => {
    let g = c.modResults.contents;
    if (!g.includes('abiFilters')) {
      g = g.replace(/defaultConfig\s*\{/, 'defaultConfig {\n        ndk { abiFilters "arm64-v8a" }');
    }
    if (!g.includes('libagora_ai_noise_suppression_extension')) {
      const list = AGORA_EXTENSIONS.map((n) => `'**/${n}'`).join(', ');
      g = g.replace(/\nandroid\s*\{/, `\nandroid {\n    packaging { jniLibs { excludes += [${list}] } }`);
    }
    // SDK beauty (Tencent) dan Agora sama-sama membawa libc++_shared.so: ambil salah satu supaya build tidak gagal
    if (!g.includes("pickFirsts += ['**/libc++_shared.so']")) {
      g = g.replace(/\nandroid\s*\{/, "\nandroid {\n    packaging { jniLibs { pickFirsts += ['**/libc++_shared.so'] } }");
    }
    c.modResults.contents = g;
    return c;
  });
};
