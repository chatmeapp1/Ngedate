/**
 * Penonton bot: 10 per room, tidak ada di room terkunci, bisa dimatikan lewat pengaturan, profil mini bot memakai foto bawaan.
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

test('daftar gift tantangan: tambah, ubah teks, tampil di detail live penonton, hapus, batas dan penolakan', async () => {
  const hostU = await register('hostchal');
  await api('PATCH', `/api/admin/users/${hostU.id}/role`, { token: admin, body: { role: 'host' } });
  await db.query(`UPDATE users SET host_status = 'approved', profile_completed = true, gender = 'female', verified = true WHERE id = $1`, [hostU.id]);
  const fan = await register('fanchal');
  const hostTok = (await api('POST', '/api/auth/login', { body: { login: 'hostchal', password: 'rahasia123' } })).body.accessToken;
  const g = [];
  for (let i = 0; i < 11; i++) g.push(Number((await db.query(`INSERT INTO gifts (name, price) VALUES ($1, 100) RETURNING id`, ['Gift ' + i])).rows[0].id));
  const jp = Number((await db.query(`INSERT INTO gifts (name, price, jackpot) VALUES ('Lucky tes', 100, true) RETURNING id`)).rows[0].id);

  // hanya host
  assert.equal((await api('GET', '/api/host/challenges', { token: fan.token })).status, 403);
  assert.equal((await api('GET', '/api/host/challenges', { token: hostTok })).body.items.length, 0);
  // tambah + ubah teks
  let r = await api('PUT', `/api/host/challenges/${g[0]}`, { token: hostTok, body: { text: 'Bernyanyi' } });
  assert.equal(r.status, 200);
  r = await api('PUT', `/api/host/challenges/${g[0]}`, { token: hostTok, body: { text: 'Tiup Ciuman' } });
  assert.equal(r.body.items.length, 1);
  assert.equal(r.body.items[0].text, 'Tiup Ciuman');
  assert.equal(r.body.items[0].name, 'Gift 0');
  // penolakan
  assert.equal((await api('PUT', `/api/host/challenges/${g[1]}`, { token: hostTok, body: { text: '   ' } })).status, 400);
  assert.equal((await api('PUT', `/api/host/challenges/${g[1]}`, { token: hostTok, body: { text: 'chat WA 08123456789' } })).status, 400);
  assert.equal((await api('PUT', `/api/host/challenges/${jp}`, { token: hostTok, body: { text: 'Lucky' } })).status, 400);
  assert.equal((await api('PUT', '/api/host/challenges/999999', { token: hostTok, body: { text: 'x' } })).status, 404);
  // batas 10
  for (let i = 1; i < 10; i++) assert.equal((await api('PUT', `/api/host/challenges/${g[i]}`, { token: hostTok, body: { text: 'Tantangan ' + i } })).status, 200);
  assert.equal((await api('PUT', `/api/host/challenges/${g[10]}`, { token: hostTok, body: { text: 'Kelebihan' } })).status, 400);

  // tampil di detail live untuk penonton
  const a = await api('POST', '/api/live/start', { token: hostTok, body: {} });
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [a.body.id]);
  const d = await api('GET', `/api/live/${a.body.id}`, { token: fan.token });
  assert.equal(d.body.challenges.length, 10);
  assert.equal(d.body.challenges[0].text, 'Tiup Ciuman');
  assert.equal(d.body.challenges[0].giftId, g[0]);

  // hapus
  r = await api('DELETE', `/api/host/challenges/${g[0]}`, { token: hostTok });
  assert.equal(r.body.items.length, 9);
});
