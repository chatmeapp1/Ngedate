/**
 * Buka WhatsApp host di room live.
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

async function api(method, p, { token, body } = {}) {
  const res = await fetch(base + p, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const A = (method, p, body) => api(method, p, { token: admin, body });
const register = async (name) => {
  const r = await api('POST', '/api/auth/register', { body: { username: name, password: 'rahasia123', displayName: name } });
  return { id: r.body.user.id, token: r.body.accessToken };
};
async function makeHost(name) {
  const h = await register(name);
  await db.query(`UPDATE users SET verified = true WHERE id = $1`, [h.id]);
  await A('PATCH', `/api/admin/users/${h.id}/role`, { role: 'host' });
  await db.query(`UPDATE users SET host_status = 'approved', profile_completed = true, gender = 'female' WHERE id = $1`, [h.id]);
  return h;
}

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

const { io: ioClient } = require('socket.io-client');
const login = async (u) => (await api('POST', '/api/auth/login', { body: { login: u, password: 'rahasia123' } })).body.accessToken;
const connect = (token) => new Promise((resolve, reject) => {
  const s = ioClient(base, { auth: { token }, transports: ['websocket'] });
  s.on('connect', () => resolve(s));
  s.on('connect_error', reject);
});
const join = (sock, id) => new Promise((r) => sock.emit('live:join', { id, fresh: true }, r));


test('buka WA di live: host pasang target, penonton yang mencapai target mendapat nomor (sekali), yang lain tidak', async () => {
  const host = await makeHost('hostwa');
  const tok = await login('hostwa');
  const fan = await register('fanwa');
  const poor = await register('poorwa');
  const late = await register('latewa');
  for (const u of [fan, poor, late]) await db.query(`UPDATE users SET coins = 100000 WHERE id = $1`, [u.id]);
  const rose = Number((await db.query(`INSERT INTO gifts (name, price, icon) VALUES ('RoseWA', 5000, '🌹') RETURNING id`)).rows[0].id);

  const a = await api('POST', '/api/live/start', { token: tok, body: { title: 'Room WA' } });
  assert.equal(a.status, 201, JSON.stringify(a.body));
  const liveId = a.body.id;
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [liveId]);

  // belum dipasang: mati
  assert.equal((await api('GET', `/api/live/${liveId}`, { token: fan.token })).body.waTarget, null);
  assert.equal((await api('GET', `/api/live/${liveId}/wa`, { token: fan.token })).body.enabled, false);

  // aturan: hanya host pemilik siaran, target dalam batas admin (min 10.000), nomor wajib
  assert.equal((await api('PUT', `/api/live/${liveId}/wa`, { token: fan.token, body: { target: 20000 } })).status, 403);
  assert.equal((await api('PUT', `/api/live/${liveId}/wa`, { token: tok, body: { target: 20000 } })).body.error.code, 'WA_NUMBER_REQUIRED');
  assert.equal((await api('PUT', `/api/live/${liveId}/wa`, { token: tok, body: { target: 500, number: '081234567890' } })).status, 400);

  // penonton sudah kirim 10.000 sebelum target dipasang
  assert.equal((await api('POST', `/api/live/${liveId}/gift`, { token: late.token, body: { giftId: rose, count: 2 } })).status, 201);

  const sLate = await connect(late.token);
  const lateGot = [];
  sLate.on('live:wa-unlocked', (e) => lateGot.push(e));
  const sFan = await connect(fan.token);
  assert.equal((await join(sFan, liveId)).ok, true);
  const targets = [];
  sFan.on('live:wa', (e) => targets.push(e));

  const set = await api('PUT', `/api/live/${liveId}/wa`, { token: tok, body: { target: 10000, number: '0812-3456-7890' } });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.equal(set.body.enabled, true);
  assert.equal(set.body.number, '081234567890');
  assert.equal(set.body.target, 10000);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(targets.at(-1).target, 10000, 'semua penonton di room diberi tahu target');
  assert.equal(targets.at(-1).number, undefined, 'nomor tidak disiarkan');
  assert.equal(lateGot.length, 1, 'penonton yang sudah mencapai target langsung dibuka');
  assert.equal(lateGot[0].link, 'https://wa.me/6281234567890');
  assert.equal((await api('GET', `/api/live/${liveId}`, { token: fan.token })).body.waTarget, 10000);

  // belum mencapai target: tidak ada nomor
  assert.equal((await api('POST', `/api/live/${liveId}/gift`, { token: fan.token, body: { giftId: rose, count: 1 } })).body.waUnlocked, null);
  const mid = (await api('GET', `/api/live/${liveId}/wa`, { token: fan.token })).body;
  assert.equal(mid.spent, 5000);
  assert.equal(mid.unlocked, false);
  assert.equal(mid.number, null);
  assert.equal(mid.link, null);

  // mencapai target: nomor keluar di respons gift dan lewat socket, hanya sekali
  const got = [];
  sFan.on('live:wa-unlocked', (e) => got.push(e));
  const hit = await api('POST', `/api/live/${liveId}/gift`, { token: fan.token, body: { giftId: rose, count: 1 } });
  assert.equal(hit.body.waUnlocked.number, '081234567890');
  assert.equal((await api('POST', `/api/live/${liveId}/gift`, { token: fan.token, body: { giftId: rose, count: 1 } })).body.waUnlocked, null, 'tidak dibuka dua kali');
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(got.length, 1);
  const done = (await api('GET', `/api/live/${liveId}/wa`, { token: fan.token })).body;
  assert.equal(done.unlocked, true);
  assert.equal(done.link, 'https://wa.me/6281234567890');

  // penonton lain tetap tertutup
  assert.equal((await api('GET', `/api/live/${liveId}/wa`, { token: poor.token })).body.number, null);

  // host mematikan: penonton baru tidak bisa membuka
  assert.equal((await api('PUT', `/api/live/${liveId}/wa`, { token: tok, body: { target: null } })).body.enabled, false);
  assert.equal((await api('GET', `/api/live/${liveId}`, { token: poor.token })).body.waTarget, null);
  await api('POST', `/api/live/${liveId}/gift`, { token: poor.token, body: { giftId: rose, count: 3 } });
  assert.equal((await api('GET', `/api/live/${liveId}/wa`, { token: poor.token })).body.unlocked, false);

  sLate.close();
  sFan.close();
});
