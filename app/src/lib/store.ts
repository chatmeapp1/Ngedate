/**
 * Versi aplikasi: 'play' = versi Google Play Store, selain itu = APK langsung (amoralive.net).
 * Diisi saat bundle dibuat (EXPO_PUBLIC_STORE=play di build AAB dan OTA kanal "play"), jadi tidak bisa berubah lewat OTA kanal lain.
 * Versi Play: tanpa game taruhan koin, tanpa Lucky Gift/Lucky Box, tanpa transfer koin seller, top up hanya lewat Google Play.
 */
export const IS_PLAY = process.env.EXPO_PUBLIC_STORE === 'play';
