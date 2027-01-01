const fs = require('fs');
const jwt = require('jsonwebtoken');
const config = require('../config');
const { ApiError } = require('../lib/errors');

/**
 * Google Play Developer API (androidpublisher v3) untuk memeriksa pembelian koin dari versi Play Store.
 * Login memakai akun layanan (service account): JWT ditandatangani kunci privat akun layanan, ditukar jadi access token.
 */
const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';
const SCOPE = 'https://www.googleapis.com/auth/androidpublisher';

let account = null;
let cached = { token: null, exp: 0 };

function serviceAccount() {
  if (account) return account;
  if (!config.googlePlayServiceAccountFile) return null;
  try {
    const j = JSON.parse(fs.readFileSync(config.googlePlayServiceAccountFile, 'utf8'));
    if (!j.client_email || !j.private_key) throw new Error('client_email / private_key kosong');
    account = j;
    return account;
  } catch (e) {
    console.error('[google-play] file akun layanan tidak bisa dibaca:', e.message);
    return null;
  }
}

const configured = () => !!serviceAccount();

async function accessToken() {
  if (cached.token && Date.now() < cached.exp - 60_000) return cached.token;
  const sa = serviceAccount();
  if (!sa) throw new ApiError(503, 'PLAY_BILLING_DISABLED', 'Pembelian lewat Google Play belum aktif');
  const now = Math.floor(Date.now() / 1000);
  const assertion = jwt.sign(
    { iss: sa.client_email, scope: SCOPE, aud: sa.token_uri || 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 },
    sa.private_key,
    { algorithm: 'RS256' }
  );
  const res = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : {};
  if (!res || !res.ok || !data.access_token) {
    console.error('[google-play] gagal login akun layanan:', res && res.status, JSON.stringify(data).slice(0, 200));
    throw new ApiError(502, 'PLAY_UNREACHABLE', 'Tidak bisa memeriksa pembelian ke Google, coba lagi');
  }
  cached = { token: data.access_token, exp: Date.now() + Number(data.expires_in || 3600) * 1000 };
  return cached.token;
}

const tokenUrl = (productId, token) =>
  `${API}/${encodeURIComponent(config.googlePlayPackage)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}`;

/** Data pembelian dari Google (purchaseState 0 = dibayar, 1 = dibatalkan, 2 = tertunda). null = token tidak dikenal Google. */
async function getPurchase(productId, token) {
  const res = await fetch(tokenUrl(productId, token), { headers: { authorization: `Bearer ${await accessToken()}` } }).catch(() => null);
  if (res && (res.status === 404 || res.status === 400 || res.status === 410)) return null;
  const data = res ? await res.json().catch(() => ({})) : {};
  if (!res || !res.ok) {
    console.error('[google-play] gagal memeriksa pembelian:', res && res.status, JSON.stringify(data).slice(0, 300));
    throw new ApiError(502, 'PLAY_UNREACHABLE', 'Tidak bisa memeriksa pembelian ke Google, coba lagi');
  }
  return data;
}

/** Tandai pembelian sudah dipakai (consume) supaya paket yang sama bisa dibeli lagi. Gagal di sini tidak fatal: app juga consume. */
async function consume(productId, token) {
  try {
    const res = await fetch(`${tokenUrl(productId, token)}:consume`, { method: 'POST', headers: { authorization: `Bearer ${await accessToken()}` } });
    if (!res.ok && res.status !== 400) console.error('[google-play] consume gagal:', res.status);
  } catch (e) {
    console.error('[google-play] consume gagal:', e.message);
  }
}

module.exports = { configured, getPurchase, consume };
