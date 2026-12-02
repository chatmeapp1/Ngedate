/**
 * Verifikasi ID token Google (Sign in with Google) tanpa library tambahan.
 * Token ditandatangani RS256 oleh Google; kuncinya diambil dari JWKS publik Google.
 *
 * Konfigurasi: GOOGLE_CLIENT_IDS = daftar Client ID yang diterima (pisah koma),
 * minimal Web Client ID yang dipakai aplikasi untuk meminta token.
 */
const crypto = require('crypto');
const { unauthorized, ApiError } = require('../lib/errors');

const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const CERTS_URL = () => process.env.GOOGLE_CERTS_URL || 'https://www.googleapis.com/oauth2/v3/certs';

let cache = { keys: new Map(), until: 0 };

function clientIds() {
  return (process.env.GOOGLE_CLIENT_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
}

function isConfigured() {
  return clientIds().length > 0;
}

async function loadKeys(force) {
  if (!force && Date.now() < cache.until && cache.keys.size) return cache.keys;
  const res = await fetch(CERTS_URL());
  if (!res.ok) throw new Error(`Gagal mengambil kunci Google (${res.status})`);
  const body = await res.json();
  const keys = new Map();
  for (const jwk of body.keys || []) {
    if (jwk.kid && jwk.kty === 'RSA') keys.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' }));
  }
  const m = /max-age=(\d+)/.exec(res.headers.get('cache-control') || '');
  cache = { keys, until: Date.now() + (m ? Number(m[1]) : 3600) * 1000 };
  return keys;
}

const b64 = (s) => Buffer.from(s, 'base64url');

function invalid() {
  return unauthorized('Login Google gagal, coba lagi', 'GOOGLE_INVALID');
}

/** @returns {Promise<{sub: string, email: string|null, emailVerified: boolean, name: string|null, picture: string|null}>} */
async function verifyIdToken(idToken) {
  const ids = clientIds();
  if (!ids.length) throw new ApiError(503, 'GOOGLE_NOT_CONFIGURED', 'Login Google belum diaktifkan di server');
  const parts = typeof idToken === 'string' ? idToken.split('.') : [];
  if (parts.length !== 3) throw invalid();

  let header;
  let claims;
  try {
    header = JSON.parse(b64(parts[0]).toString('utf8'));
    claims = JSON.parse(b64(parts[1]).toString('utf8'));
  } catch {
    throw invalid();
  }
  if (header.alg !== 'RS256' || !header.kid) throw invalid();

  let keys = await loadKeys(false);
  let key = keys.get(header.kid);
  if (!key) {
    // Google memutar kunci: muat ulang sekali
    keys = await loadKeys(true);
    key = keys.get(header.kid);
  }
  if (!key) throw invalid();

  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, b64(parts[2]));
  if (!ok) throw invalid();

  const now = Math.floor(Date.now() / 1000);
  if (!ISSUERS.includes(claims.iss)) throw invalid();
  if (!ids.includes(claims.aud)) throw invalid();
  if (typeof claims.exp !== 'number' || claims.exp < now - 30) throw invalid();
  if (typeof claims.sub !== 'string' || !claims.sub) throw invalid();

  return {
    sub: claims.sub,
    email: typeof claims.email === 'string' ? claims.email.toLowerCase() : null,
    emailVerified: claims.email_verified === true || claims.email_verified === 'true',
    name: typeof claims.name === 'string' ? claims.name : null,
    picture: typeof claims.picture === 'string' ? claims.picture : null,
  };
}

function resetCache() {
  cache = { keys: new Map(), until: 0 };
}

module.exports = { verifyIdToken, isConfigured, resetCache };
