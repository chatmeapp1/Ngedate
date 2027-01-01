/**
 * Versi Google Play (header x-app-store: play): fitur yang dilarang Google ditolak server.
 * PERINGATAN: database di DATABASE_URL akan DIKOSONGKAN.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const bcrypt = require('bcryptjs');

process.env.NODE_ENV = 'test';
process.env.MIDTRANS_SERVER_KEY = 'SB-Mid-server-testkey';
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

async function api(method, p, { token, body, play } = {}) {
  const res = await fetch(base + p, {
    method,
    headers: { 'content-type': 'application/json', ...(play ? { 'x-app-store': 'play' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const A = (method, p, body) => api(method, p, { token: admin, body });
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



test('versi Play: game, Lucky, seller dan top up di luar Google ditolak; versi APK tetap normal', async () => {
  const u = await register('penggunaplay');
  await A('PATCH', '/api/admin/settings', { topup_contact: '6281234567890', topup_gateway: 1 });
  // daftar gift: gift jackpot disembunyikan untuk Play
  await db.query(`INSERT INTO gifts (name, price, jackpot, active) VALUES ('GiftLuckyTes', 10, true, true), ('GiftBiasaTes', 10, false, true)`);
  const gApk = (await api('GET', '/api/gifts', { token: u.token })).body.map((g) => g.name);
  const gPlay = (await api('GET', '/api/gifts', { token: u.token, play: true })).body.map((g) => g.name);
  assert.ok(gApk.includes('GiftLuckyTes'));
  assert.ok(!gPlay.includes('GiftLuckyTes'));
  assert.ok(gPlay.includes('GiftBiasaTes'));

  for (const p of ['/api/park', '/api/gem/state', '/api/slots/spin', '/api/candy', '/api/patti', '/api/luck', '/api/lucky', '/api/jackpot', '/api/seller']) {
    const r = await api('GET', p, { token: u.token, play: true });
    assert.equal(r.status, 403, p);
    assert.equal(r.body.error.code, 'PLAY_UNAVAILABLE', p);
  }
  assert.equal((await api('POST', '/api/live/1/lucky', { token: u.token, play: true, body: {} })).status, 403);
  const jg = (await db.query(`SELECT id FROM gifts WHERE name = 'GiftLuckyTes'`)).rows[0].id;
  assert.equal((await api('POST', '/api/live/1/gift', { token: u.token, play: true, body: { giftId: jg } })).body.error.code, 'PLAY_UNAVAILABLE');

  const pk = (await api('GET', '/api/packages', { token: u.token, play: true })).body;
  assert.equal(pk.contact, null);
  assert.equal(pk.pay, false);
  assert.equal(pk.promo, null);
  assert.ok(pk.packages.length > 0);
  assert.equal((await api('POST', `/api/packages/${pk.packages[0].id}/order`, { token: u.token, play: true })).status, 403);

  // versi APK: tidak terpengaruh
  const apk = (await api('GET', '/api/packages', { token: u.token })).body;
  assert.equal(apk.contact, '6281234567890');
  assert.notEqual((await api('GET', '/api/lucky', { token: u.token })).status, 403);
});
