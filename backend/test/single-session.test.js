/**
 * Satu perangkat aktif per akun, serta IP & device ID untuk admin.
 * PERINGATAN: database di DATABASE_URL akan DIKOSONGKAN.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const bcrypt = require('bcryptjs');

process.env.NODE_ENV = 'test';
if (!process.env.DATABASE_URL || !/test/.test(process.env.DATABASE_URL)) {
  throw new Error('Set DATABASE_URL ke database khusus test (nama mengandung "test")');
}

const db = require('../src/db');
const { migrate } = require('../src/migrate');
const { createApp } = require('../src/app');
const realtime = require('../src/realtime');

let server;
let base;
let admin;

async function api(method, p, { token, body, device } = {}) {
  const res = await fetch(base + p, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(device ? { 'x-device-id': device } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const register = async (name) => {
  const r = await api('POST', '/api/auth/register', { body: { username: name, password: 'rahasia123', displayName: name } });
  return { id: r.body.user.id, token: r.body.accessToken };
};

before(async () => {
  await db.query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
  await migrate();
  const hash = await bcrypt.hash('admin123', 4);
  await db.query(`INSERT INTO users (username, password_hash, display_name, role) VALUES ('admin', $1, 'Admin', 'admin')`, [hash]);
  server = http.createServer(createApp());
  realtime.attach(server);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await api('POST', '/api/auth/login', { body: { login: 'admin', password: 'admin123' } })).body.accessToken;
});

after(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await db.pool.end();
});

const login = async (username, device) => {
  const r = await api('POST', '/api/auth/login', { body: { login: username, password: 'rahasia123' }, device });
  return r.body;
};

test('login di perangkat lain mengeluarkan perangkat lama (token & refresh token)', async () => {
  const reg = await api('POST', '/api/auth/register', { body: { username: 'duaperangkat', password: 'rahasia123', displayName: 'Dua' }, device: 'device-aaaaaaaa' });
  assert.equal(reg.status, 201);
  const A = reg.body;
  assert.equal((await api('GET', '/api/notifications/unread-count', { token: A.accessToken })).status, 200);

  const B = await login('duaperangkat', 'device-bbbbbbbb');
  assert.ok(B.accessToken);
  // perangkat A ditolak dengan kode khusus
  const old = await api('GET', '/api/notifications/unread-count', { token: A.accessToken });
  assert.equal(old.status, 401);
  assert.equal(old.body.error.code, 'SESSION_REPLACED');
  const oldRefresh = await api('POST', '/api/auth/refresh', { body: { refreshToken: A.refreshToken } });
  assert.equal(oldRefresh.status, 401);
  assert.equal(oldRefresh.body.error.code, 'SESSION_REPLACED');
  // perangkat B tetap jalan, termasuk refresh
  assert.equal((await api('GET', '/api/notifications/unread-count', { token: B.accessToken })).status, 200);
  const rf = await api('POST', '/api/auth/refresh', { body: { refreshToken: B.refreshToken } });
  assert.equal(rf.status, 200);
  assert.equal((await api('GET', '/api/notifications/unread-count', { token: rf.body.accessToken })).status, 200);

  // login ulang di perangkat A mengeluarkan B
  const A2 = await login('duaperangkat', 'device-aaaaaaaa');
  assert.equal((await api('GET', '/api/notifications/unread-count', { token: rf.body.accessToken })).status, 401);
  assert.equal((await api('GET', '/api/notifications/unread-count', { token: A2.accessToken })).status, 200);
});

test('admin boleh login di banyak perangkat sekaligus', async () => {
  const a1 = await login('admin', 'adm-device-1').catch(() => null);
  const r1 = await api('POST', '/api/auth/login', { body: { login: 'admin', password: 'admin123' } });
  const r2 = await api('POST', '/api/auth/login', { body: { login: 'admin', password: 'admin123' } });
  assert.equal((await api('GET', '/api/admin/stats', { token: r1.body.accessToken })).status, 200);
  assert.equal((await api('GET', '/api/admin/stats', { token: r2.body.accessToken })).status, 200);
});

test('admin melihat IP, device ID, dan akun lain di device yang sama', async () => {
  const dev = 'shared-device-xyz1';
  await api('POST', '/api/auth/register', { body: { username: 'akunsatu', password: 'rahasia123', displayName: 'Satu' }, device: dev });
  const two = await api('POST', '/api/auth/register', { body: { username: 'akundua', password: 'rahasia123', displayName: 'Dua' }, device: dev });
  const list = (await api('GET', '/api/admin/users?q=akundua', { token: admin })).body;
  const u = list.find((x) => x.username === 'akundua');
  assert.equal(u.lastDeviceId, dev);
  assert.ok(u.lastIp);
  assert.ok(u.lastLoginAt);
  assert.equal(u.deviceOthers, 1);
  const lg = (await api('GET', `/api/admin/users/${two.body.user.id}/logins`, { token: admin })).body;
  assert.equal(lg.logins[0].deviceId, dev);
  assert.deepEqual(lg.sameDevice.map((x) => x.username), ['akunsatu']);
  assert.equal((await api('GET', `/api/admin/users/${two.body.user.id}/logins`, { token: two.body.accessToken })).status, 403);
});
