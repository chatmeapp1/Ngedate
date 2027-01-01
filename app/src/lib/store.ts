/**
 * Versi aplikasi: 'play' = versi Google Play Store, selain itu = APK langsung (amoralive.net).
 * Diisi saat bundle dibuat (EXPO_PUBLIC_STORE=play di build AAB dan OTA kanal "play"), jadi tidak bisa berubah lewat OTA kanal lain.
 * Versi Play sama dengan APK, kecuali top up: hanya lewat Google Play Billing (tanpa WhatsApp / DOKU / Midtrans / promo).
 */
export const IS_PLAY = process.env.EXPO_PUBLIC_STORE === 'play';
