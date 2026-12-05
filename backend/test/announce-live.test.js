/**
 * Pengumuman global live: gift besar dan kemenangan Lucky besar muncul di semua ruang live.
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
const connect = (token) => new Promise((resolve, reject) => {
  const s = ioClient(base, { auth: { token }, transports: ['websocket'] });
  s.on('connect', () => resolve(s));
  s.on('connect_error', reject);
});
const setSetting = (k, v) => db.query(`INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [k, JSON.stringify(v)]);
const login = async (u) => (await api('POST', '/api/auth/login', { body: { login: u, password: 'rahasia123' } })).body.accessToken;
const goLive = async (tok) => {
  const a = await api('POST', '/api/live/start', { token: tok, body: {} });
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [a.body.id]);
  return a.body.id;
};

test('gift >= 200.000 dan menang Lucky >= 5.000 diumumkan ke semua ruang live; yang kecil tidak', async () => {
  const hostA = await makeHost('hosta');
  const hostB = await makeHost('hostb');
  const fan = await register('fanann');
  const viewer = await register('viewerann');
  await db.query(`UPDATE users SET coins = 5000000 WHERE id = $1`, [fan.id]);
  const big = Number((await db.query(`INSERT INTO gifts (name, price, icon) VALUES ('Sport', 200000, '🏎️') RETURNING id`)).rows[0].id);
  const small = Number((await db.query(`INSERT INTO gifts (name, price, icon) VALUES ('Mawar', 1000, '🌹') RETURNING id`)).rows[0].id);
  const lucky = Number((await db.query(`INSERT INTO gifts (name, price, icon, jackpot) VALUES ('Lucky 3000', 3000, '🍀', true) RETURNING id`)).rows[0].id);
  const liveA = await goLive(await login('hosta'));
  const liveB = await goLive(await login('hostb'));

  // penonton ada di ruang live B (bukan ruang tempat gift dikirim)
  const sv = await connect(viewer.token);
  await new Promise((r) => sv.emit('live:join', { id: liveB, fresh: true }, r));
  const got = [];
  sv.on('live:announce', (e) => got.push(e));
  // host di ruang siarannya sendiri juga menerima pengumuman
  const hostSock = await connect(await login('hostb'));
  const ack = await new Promise((r) => hostSock.emit('live:join', { id: liveB, fresh: true }, r));
  assert.equal(ack.host, true);
  // host A tidak pernah masuk room live lewat socket: tetap menerima lewat room pribadinya
  const hostASock = await connect(await login('hosta'));
  const hostAGot = [];
  hostASock.on('live:announce', (e) => hostAGot.push(e));
  const hostGot = [];
  hostSock.on('live:announce', (e) => hostGot.push(e));
  // pengguna yang tidak ada di ruang live tidak menerima
  const so = await connect((await register('outsider')).token);
  const outside = [];
  so.on('live:announce', (e) => outside.push(e));

  assert.equal((await api('POST', `/api/live/${liveA}/gift`, { token: fan.token, body: { giftId: small, count: 5 } })).status, 201);
  assert.equal((await api('POST', `/api/live/${liveA}/gift`, { token: fan.token, body: { giftId: big, count: 1 } })).status, 201);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(got.length, 1);
  assert.equal(got[0].kind, 'gift');
  assert.equal(got[0].from.displayName, 'fanann');
  assert.equal(got[0].gift.name, 'Sport');
  assert.equal(got[0].coins, 200000);
  assert.equal(got[0].liveId, liveA);

  // Lucky: tabel 100% x2 -> menang 6.000 (>= 5.000) diumumkan; menang 6.000 dari gift 3.000
  await setSetting('jackpot_table', [[2, 100]]);
  await setSetting('jackpot_pity', 0);
  const r = await api('POST', `/api/live/${liveA}/gift`, { token: fan.token, body: { giftId: lucky, count: 1 } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.jackpot.winCoins, 6000);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(got.length, 2);
  assert.equal(hostGot.length, 2);
  assert.equal(hostAGot.length, 2);
  assert.equal(got[1].kind, 'lucky');
  assert.equal(got[1].coins, 6000);
  // di bawah ambang (2 x 2.000 = 4.000): tidak diumumkan
  await db.query(`UPDATE gifts SET price = 2000 WHERE id = $1`, [lucky]);
  await api('POST', `/api/live/${liveA}/gift`, { token: fan.token, body: { giftId: lucky, count: 1 } });
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(got.length, 2);
  // 0 = nonaktif
  await setSetting('announce_gift_min', 0);
  await api('POST', `/api/live/${liveA}/gift`, { token: fan.token, body: { giftId: big, count: 1 } });
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(got.length, 2);
  assert.equal(outside.length, 0);
  sv.close();
  hostSock.close();
  hostASock.close();
  so.close();
});
