require('dotenv').config();

function required(name, fallbackForDev) {
  const value = process.env[name];
  if (value) return value;
  if (process.env.NODE_ENV === 'production') {
    throw new Error(`Environment variable ${name} wajib diisi di production`);
  }
  return fallbackForDev;
}

module.exports = {
  // Midtrans (top up koin). Kunci kosong = fitur nonaktif. Kunci berawalan "SB-" = Sandbox, selain itu Production.
  midtransServerKey: process.env.MIDTRANS_SERVER_KEY || '',
  midtransClientKey: process.env.MIDTRANS_CLIENT_KEY || '',
  // Kunci untuk memeriksa tanda tangan notifikasi (Signature Secret Key di dashboard). Kosong = pakai Server Key.
  midtransSignatureKey: process.env.MIDTRANS_SIGNATURE_KEY || '',
  // DOKU Checkout (top up koin). Client ID + Secret Key dari dashboard DOKU. DOKU_SANDBOX=true = server sandbox.
  dokuClientId: process.env.DOKU_CLIENT_ID || '',
  dokuSecretKey: process.env.DOKU_SECRET_KEY || '',
  dokuSandbox: process.env.DOKU_SANDBOX === 'true',
  // Alamat webhook yang dikirim di tiap pesanan DOKU (tidak perlu diisi di dashboard). Bawaan: https://<ADMIN_HOST pertama>/api/payments/doku
  dokuNotifyUrl:
    process.env.DOKU_NOTIFY_URL ||
    ((process.env.ADMIN_HOST || '').split(',')[0].trim() ? `https://${(process.env.ADMIN_HOST || '').split(',')[0].trim()}/api/payments/doku` : ''),
  // Google Play Billing: file JSON akun layanan (service account) Google Cloud yang punya akses ke Play Console.
  // Kosong = top up versi Play nonaktif. Simpan file di server saja (jangan di repo).
  googlePlayServiceAccountFile: process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_FILE || '',
  googlePlayPackage: process.env.GOOGLE_PLAY_PACKAGE || 'app.amora.chat',
  port: Number(process.env.PORT || 3000),
  databaseUrl: required('DATABASE_URL', 'postgres://postgres@127.0.0.1:5432/ngedate'),
  databaseSsl: process.env.DATABASE_SSL === 'true',
  jwtSecret: required('JWT_SECRET', 'dev-only-access-secret'),
  refreshSecret: required('REFRESH_TOKEN_SECRET', 'dev-only-refresh-secret'),
  accessTokenTtl: '15m',
  refreshTokenDays: 30,
  // Interval pengecekan pesan yang belum dibalas (refund otomatis)
  // Penyedia live: 'mediamtx' (RTMP + LL-HLS, server sendiri) atau 'agora' (RTC, layanan Agora)
  // atau 'livekit' (RTC, server LiveKit sendiri)
  liveProvider: ['agora', 'livekit'].includes(process.env.LIVE_PROVIDER) ? process.env.LIVE_PROVIDER : 'mediamtx',
  // LiveKit: alamat untuk app (wss://...), API key & secret (hanya di .env server), alamat API opsional (default sama dengan LIVEKIT_URL)
  livekitUrl: process.env.LIVEKIT_URL || '',
  livekitApiUrl: process.env.LIVEKIT_API_URL || '',
  livekitApiKey: process.env.LIVEKIT_API_KEY || '',
  livekitApiSecret: process.env.LIVEKIT_API_SECRET || '',
  // Uji LiveKit: id host (dipisah koma) yang memakai LiveKit walau LIVE_PROVIDER masih agora. Host lain tidak berubah.
  livekitTestHosts: (process.env.LIVEKIT_TEST_HOSTS || '').split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0),
  agoraAppId: process.env.AGORA_APP_ID || '',
  // Kosong = proyek Agora mode 'App ID only' (tanpa token, hanya untuk uji coba)
  agoraAppCertificate: process.env.AGORA_APP_CERTIFICATE || '',
  // Opsional: kunci REST Agora (Customer ID/Secret) agar admin bisa benar-benar mengeluarkan host dari channel saat menghentikan live
  agoraCustomerId: process.env.AGORA_CUSTOMER_ID || '',
  agoraCustomerSecret: process.env.AGORA_CUSTOMER_SECRET || '',
  // Live stream: media server (MediaMTX). Kosongkan LIVE_MEDIA_API untuk mematikan sinkronisasi.
  liveMediaApi: process.env.LIVE_MEDIA_API === undefined ? 'http://127.0.0.1:9997' : process.env.LIVE_MEDIA_API,
  liveHlsUpstream: process.env.LIVE_HLS_UPSTREAM || 'http://127.0.0.1:8888',
  // Alamat RTMP yang ditampilkan ke host (HP/PC host harus bisa menjangkaunya), mis. rtmp://192.168.1.5:1935/live
  liveRtmpPublic: process.env.LIVE_RTMP_PUBLIC || 'rtmp://127.0.0.1:1935/live',
  // IP tambahan (pisah koma) yang boleh memanggil /api/live-media/auth selain localhost
  liveAuthAllow: (process.env.LIVE_AUTH_ALLOW || '').split(',').map((x) => x.trim()).filter(Boolean),
  refundJobIntervalMs: Number(process.env.REFUND_JOB_INTERVAL_MS || 60_000),
};
