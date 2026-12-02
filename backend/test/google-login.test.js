/**
 * Login Google: verifikasi ID token (RS256 + JWKS), akun baru, masuk ulang, penautan akun lama.
 * PERINGATAN: database di DATABASE_URL akan DIKOSONGKAN.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const crypto = require('crypto');

process.env.NODE_ENV = 'test';
if (!process.env.DATABASE_URL || !/test/.test(process.env.DATABASE_URL)) {
  throw new Error('Set DATABASE_URL ke database khusus test (nama mengandung "test")');
}

const db = require('../src/db');
const { migrate } = require('../src/migrate');
const { createApp } = require('../src/app');
const google = require('../src/services/googleAuth');

const CLIENT_ID = 'web-client-123.apps.googleusercontent.com';
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = 'kid-test-1';

let server;
let certsServer;
let base;
let certHits = 0;

const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
function makeToken(claims = {}, { key = privateKey, kid = KID, alg = 'RS256' } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg, kid, typ: 'JWT' });
  const body = b64({
    iss: 'https://accounts.google.com',
    aud: CLIENT_ID,
    sub: 'sub-1',
    email: 'orang@example.com',
    email_verified: true,
    name: 'Orang Google',
    iat: now,
    exp: now + 3600,
    ...claims,
  });
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${head}.${body}`), key).toString('base64url');
  return `${head}.${body}.${sig}`;
}

async function api(method, p, { token, body } = {}) {
  const res = await fetch(base + p, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

before(async () => {
  await db.query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
  await migrate();
  certsServer = http.createServer((req, res) => {
    certHits++;
    res.setHeader('content-type', 'application/json');
    res.setHeader('cache-control', 'public, max-age=3600');
    res.end(JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: KID, use: 'sig', alg: 'RS256' }] }));
  });
  await new Promise((r) => certsServer.listen(0, r));
  process.env.GOOGLE_CERTS_URL = `http://127.0.0.1:${certsServer.address().port}/certs`;
  process.env.GOOGLE_CLIENT_IDS = `${CLIENT_ID}, android-client.apps.googleusercontent.com`;
  google.resetCache();
  server = http.createServer(createApp());
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  certsServer.closeAllConnections();
  await new Promise((r) => certsServer.close(r));
  await db.pool.end();
});

test('config: aktif bila Client ID diisi', async () => {
  const r = await api('GET', '/api/auth/google/config');
  assert.equal(r.body.enabled, true);
});

test('token valid pertama kali: akun baru dibuat, dengan nama dan email dari Google', async () => {
  const r = await api('POST', '/api/auth/google', { body: { idToken: makeToken(), countryCode: 'id' } });
  assert.equal(r.status, 201);
  assert.equal(r.body.isNew, true);
  assert.ok(r.body.accessToken && r.body.refreshToken);
  assert.equal(r.body.user.displayName, 'Orang Google');
  assert.equal(r.body.user.role, 'user');
  const { rows } = await db.query(`SELECT google_sub, google_email, email, country_code FROM users WHERE id = $1`, [r.body.user.id]);
  assert.equal(rows[0].google_sub, 'sub-1');
  assert.equal(rows[0].email, 'orang@example.com');
  assert.equal(rows[0].country_code, 'ID');
});

test('token yang sama lagi: masuk ke akun yang sama, bukan akun baru', async () => {
  const a = await api('POST', '/api/auth/google', { body: { idToken: makeToken({ name: 'Nama Berubah' }) } });
  assert.equal(a.status, 200);
  assert.equal(a.body.isNew, false);
  const { rows } = await db.query(`SELECT count(*)::int AS n FROM users WHERE google_sub = 'sub-1'`);
  assert.equal(rows[0].n, 1);
});

test('kunci Google tersimpan di cache (tidak mengunduh ulang tiap login)', async () => {
  const before = certHits;
  await api('POST', '/api/auth/google', { body: { idToken: makeToken() } });
  assert.equal(certHits, before);
});

test('email sudah dipakai akun lain: akun Google tetap dibuat tanpa email ganda', async () => {
  await api('POST', '/api/auth/register', { body: { username: 'pemilik', password: 'rahasia123', email: 'dipakai@example.com' } });
  const r = await api('POST', '/api/auth/google', { body: { idToken: makeToken({ sub: 'sub-2', email: 'dipakai@example.com' }) } });
  assert.equal(r.status, 201);
  const { rows } = await db.query(`SELECT email, google_email FROM users WHERE google_sub = 'sub-2'`);
  assert.equal(rows[0].email, null);
  assert.equal(rows[0].google_email, 'dipakai@example.com');
});

test('email Google belum terverifikasi tidak disimpan sebagai email akun', async () => {
  const r = await api('POST', '/api/auth/google', { body: { idToken: makeToken({ sub: 'sub-3', email: 'x@example.com', email_verified: false }) } });
  assert.equal(r.status, 201);
  const { rows } = await db.query(`SELECT email FROM users WHERE google_sub = 'sub-3'`);
  assert.equal(rows[0].email, null);
});

test('token ditolak: tanda tangan salah, audience salah, kedaluwarsa, issuer salah, alg none, sampah', async () => {
  const now = Math.floor(Date.now() / 1000);
  const bad = [
    makeToken({}, { key: other.privateKey }),
    makeToken({ aud: 'client-lain' }),
    makeToken({ exp: now - 600 }),
    makeToken({ iss: 'https://evil.example.com' }),
    makeToken({}, { kid: 'kid-tidak-ada' }),
    `${b64({ alg: 'none', kid: KID })}.${b64({ sub: 'x', aud: CLIENT_ID, iss: 'accounts.google.com', exp: now + 600 })}.`,
    'bukan-token',
  ];
  for (const idToken of bad) {
    const r = await api('POST', '/api/auth/google', { body: { idToken: idToken.length < 20 ? idToken.padEnd(20, 'x') : idToken } });
    assert.ok([400, 401].includes(r.status), `harus ditolak: ${idToken.slice(0, 30)} -> ${r.status}`);
  }
  const { rows } = await db.query(`SELECT count(*)::int AS n FROM users WHERE google_sub = 'x'`);
  assert.equal(rows[0].n, 0);
});

test('akun ditangguhkan tidak bisa masuk lewat Google', async () => {
  await db.query(`UPDATE users SET status = 'suspended' WHERE google_sub = 'sub-1'`);
  const r = await api('POST', '/api/auth/google', { body: { idToken: makeToken() } });
  assert.equal(r.status, 403);
  await db.query(`UPDATE users SET status = 'active' WHERE google_sub = 'sub-1'`);
});

test('tautkan Google ke akun lama; lalu login Google masuk ke akun itu', async () => {
  const reg = await api('POST', '/api/auth/register', { body: { username: 'lama', password: 'rahasia123' } });
  const link = await api('POST', '/api/account/google/link', {
    token: reg.body.accessToken,
    body: { idToken: makeToken({ sub: 'sub-lama', email: 'lama@example.com' }) },
  });
  assert.equal(link.status, 200);
  const login = await api('POST', '/api/auth/google', { body: { idToken: makeToken({ sub: 'sub-lama', email: 'lama@example.com' }) } });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.id, reg.body.user.id);
});

test('tautkan ditolak bila akun Google sudah dipakai akun lain', async () => {
  const reg = await api('POST', '/api/auth/register', { body: { username: 'lain', password: 'rahasia123' } });
  const r = await api('POST', '/api/account/google/link', { token: reg.body.accessToken, body: { idToken: makeToken({ sub: 'sub-1' }) } });
  assert.equal(r.status, 409);
});

test('tautkan butuh login; tanpa Client ID di server -> 503', async () => {
  const noAuth = await api('POST', '/api/account/google/link', { body: { idToken: makeToken() } });
  assert.equal(noAuth.status, 401);
  const saved = process.env.GOOGLE_CLIENT_IDS;
  process.env.GOOGLE_CLIENT_IDS = '';
  const cfg = await api('GET', '/api/auth/google/config');
  assert.equal(cfg.body.enabled, false);
  const r = await api('POST', '/api/auth/google', { body: { idToken: makeToken() } });
  assert.equal(r.status, 503);
  assert.equal(r.body.error.code ?? r.body.code, 'GOOGLE_NOT_CONFIGURED');
  process.env.GOOGLE_CLIENT_IDS = saved;
});

test('hapus akun melepas tautan Google, sehingga Google itu bisa daftar lagi', async () => {
  const a = await api('POST', '/api/auth/google', { body: { idToken: makeToken({ sub: 'sub-hapus', email: 'h@example.com' }) } });
  assert.equal(a.status, 201);
  assert.equal(a.body.user.googleLinked, true);
  const del = await api('POST', '/api/account/delete', { token: a.body.accessToken, body: { confirm: 'HAPUS' } });
  assert.equal(del.status, 200);
  const b = await api('POST', '/api/auth/google', { body: { idToken: makeToken({ sub: 'sub-hapus', email: 'h@example.com' }) } });
  assert.equal(b.status, 201);
  assert.notEqual(b.body.user.id, a.body.user.id);
});
