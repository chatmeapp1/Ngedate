/**
 * Lucky Gift: baris kemenangan di obrolan memakai total beruntun (tap bertubi-tubi).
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
const jackpot = require('../src/services/jackpot');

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

test('tap beruntun: baris kemenangan muncul saat total beruntun mencapai batas, walau tiap tap di bawah batas', async () => {
  const setting = (k, v) => db.query(`INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [k, JSON.stringify(v)]);
  await api('POST', '/api/admin/jackpot/seed', { token: admin });
  // tabel 100% x2: tiap tap pada gift 1000 menang 2.000 (di bawah 5.000)
  await setting('jackpot_table', [[2, 100]]);
  await setting('jackpot_pity', 0);
  await setting('lucky_chat_min', 5000);
  const hostU = await register('hostrun');
  await api('PATCH', `/api/admin/users/${hostU.id}/role`, { token: admin, body: { role: 'host' } });
  await db.query(`UPDATE users SET host_status = 'approved', profile_completed = true, gender = 'female', verified = true WHERE id = $1`, [hostU.id]);
  const fan = await register('fanrun');
  await db.query(`UPDATE users SET coins = 1000000 WHERE id = $1`, [fan.id]);
  const gid = Number((await db.query(`SELECT id FROM gifts WHERE jackpot AND price = 1000`)).rows[0].id);
  const tok = (await api('POST', '/api/auth/login', { body: { login: 'hostrun', password: 'rahasia123' } })).body.accessToken;
  const a = await api('POST', '/api/live/start', { token: tok, body: {} });
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [a.body.id]);
  const lines = async () => (await api('GET', `/api/live/${a.body.id}`, { token: fan.token })).body.chat.filter((m) => m.winInfo);

  // tap 1 dan 2: total 2.000 dan 4.000 -> belum ada baris
  for (let i = 0; i < 2; i++) assert.equal((await api('POST', `/api/live/${a.body.id}/gift`, { token: fan.token, body: { giftId: gid, count: 1 } })).status, 201);
  assert.equal((await lines()).length, 0);
  // tap 3: total 6.000 >= 5.000 -> satu baris berisi total beruntun
  await api('POST', `/api/live/${a.body.id}/gift`, { token: fan.token, body: { giftId: gid, count: 1 } });
  let l = await lines();
  assert.equal(l.length, 1);
  assert.equal(l[0].winInfo.coins, 6000);
  assert.match(l[0].body, /^Selamat fanrun mendapatkan 6000 dari Lucky 1000 x2$/);
  // tap 4: total 8.000 (masih kelipatan ke-1) -> tidak ada baris baru; tap 5: 10.000 (kelipatan ke-2) -> baris baru
  await api('POST', `/api/live/${a.body.id}/gift`, { token: fan.token, body: { giftId: gid, count: 1 } });
  assert.equal((await lines()).length, 1);
  await api('POST', `/api/live/${a.body.id}/gift`, { token: fan.token, body: { giftId: gid, count: 1 } });
  l = await lines();
  assert.equal(l.length, 2);
  assert.equal(l[1].winInfo.coins, 10000);

  // combo dari panel (x10): satu kiriman langsung 20.000 -> baris muncul
  await api('POST', `/api/live/${a.body.id}/gift`, { token: fan.token, body: { giftId: gid, count: 10 } });
  assert.ok((await lines()).length >= 3);
});

test('kemenangan kecil tampil sebagai pil sementara (event) untuk semua orang di room, bukan baris obrolan', async () => {
  const { io: ioClient } = require('socket.io-client');
  const setting = (k, v) => db.query(`INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [k, JSON.stringify(v)]);
  await setting('jackpot_table', [[2, 100]]);
  await setting('jackpot_pity', 0);
  await setting('lucky_chat_min', 100000);
  await setting('lucky_ticker_min', 200);
  const hostU = await register('hosttick');
  await api('PATCH', `/api/admin/users/${hostU.id}/role`, { token: admin, body: { role: 'host' } });
  await db.query(`UPDATE users SET host_status = 'approved', profile_completed = true, gender = 'female', verified = true WHERE id = $1`, [hostU.id]);
  const fan = await register('fantick');
  const viewer = await register('viewtick');
  await db.query(`UPDATE users SET coins = 1000000 WHERE id = $1`, [fan.id]);
  const gid = Number((await db.query(`SELECT id FROM gifts WHERE jackpot AND price = 1000`)).rows[0].id);
  const tok = (await api('POST', '/api/auth/login', { body: { login: 'hosttick', password: 'rahasia123' } })).body.accessToken;
  const a = await api('POST', '/api/live/start', { token: tok, body: {} });
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [a.body.id]);
  const connect = (token) => new Promise((resolve, reject) => {
    const s = ioClient(base, { auth: { token }, transports: ['websocket'] });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
  const sv = await connect(viewer.token);
  await new Promise((r) => sv.emit('live:join', { id: a.body.id, fresh: true }, r));
  const sh = await connect(tok);
  await new Promise((r) => sh.emit('live:join', { id: a.body.id }, r));
  const got = [];
  const gotHost = [];
  sv.on('live:luckywin', (e) => got.push(e));
  sh.on('live:luckywin', (e) => gotHost.push(e));

  // tap menang 2.000: di atas batas pil (200), di bawah batas obrolan -> pil untuk penonton dan host, tanpa baris obrolan
  await api('POST', `/api/live/${a.body.id}/gift`, { token: fan.token, body: { giftId: gid, count: 1 } });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(got.length, 1);
  assert.equal(got[0].win, 2000);
  assert.equal(got[0].from.displayName, 'fantick');
  assert.equal(gotHost.length, 1);
  const chat = (await api('GET', `/api/live/${a.body.id}`, { token: viewer.token })).body.chat;
  assert.equal(chat.filter((m) => m.winInfo).length, 0);

  // batas pil dinaikkan di atas kemenangan: tidak ada pil
  await setting('lucky_ticker_min', 3000);
  await api('POST', `/api/live/${a.body.id}/gift`, { token: fan.token, body: { giftId: gid, count: 1 } });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(got.length, 1);
  sv.close();
  sh.close();
});
