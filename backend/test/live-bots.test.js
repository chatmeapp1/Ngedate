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

test('10 bot per room, room terkunci tanpa bot, bisa dimatikan, profil bot memakai foto bawaan', async () => {
  const hostU = await register('hostbot');
  await api('PATCH', `/api/admin/users/${hostU.id}/role`, { token: admin, body: { role: 'host' } });
  await db.query(`UPDATE users SET host_status = 'approved', profile_completed = true, gender = 'female', verified = true WHERE id = $1`, [hostU.id]);
  const fan = await register('fanbot');
  const hostTok = (await api('POST', '/api/auth/login', { body: { login: 'hostbot', password: 'rahasia123' } })).body.accessToken;
  const a = await api('POST', '/api/live/start', { token: hostTok, body: {} });
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [a.body.id]);
  const id = a.body.id;

  await api('PATCH', '/api/admin/settings', { token: admin, body: { live_bots: 10 } });

  // jumlah penonton di daftar dan detail = 10 bot (belum ada penonton asli)
  const list = await api('GET', '/api/live', { token: fan.token });
  assert.equal(list.body.find((x) => x.id === id).viewers, 10);
  const detail = await api('GET', `/api/live/${id}`, { token: fan.token });
  assert.equal(detail.body.viewers, 10);

  // daftar penonton: 10 bot dengan foto bawaan dan tanda bot
  const vl = await api('GET', `/api/live/${id}/viewers`, { token: fan.token });
  assert.equal(vl.body.viewers.length, 10);
  assert.equal(vl.body.count, 10);
  assert.ok(vl.body.viewers.every((v) => v.bot && /^\/bots\/bot-[mf]\.webp$/.test(v.avatarUrl)));
  // profil mini bot
  const bid = vl.body.viewers[0].id;
  const mini = await api('GET', `/api/live/${id}/viewers/${bid}`, { token: fan.token });
  assert.equal(mini.status, 200);
  assert.equal(mini.body.bot, true);
  assert.match(mini.body.avatarUrl, /^\/bots\/bot-[mf]\.webp$/);
  // id bot room lain tidak dikenali
  assert.equal((await api('GET', `/api/live/${id}/viewers/${bid + 100}`, { token: fan.token })).status, 404);

  // dimatikan lewat pengaturan
  await api('PATCH', '/api/admin/settings', { token: admin, body: { live_bots: 0 } });
  assert.equal((await api('GET', `/api/live/${id}/viewers`, { token: fan.token })).body.viewers.length, 0);
  await api('PATCH', '/api/admin/settings', { token: admin, body: { live_bots: 10 } });
  assert.equal((await api('GET', `/api/live/${id}/viewers`, { token: fan.token })).body.viewers.length, 10);

  // room terkunci: tanpa bot
  const gid = Number((await db.query(`INSERT INTO gifts (name, price) VALUES ('Tiket tes', 500) RETURNING id`)).rows[0].id);
  const t = await api('PUT', `/api/live/${id}/ticket`, { token: hostTok, body: { giftId: gid } });
  assert.equal(t.status, 200, JSON.stringify(t.body));
  const locked = await api('GET', '/api/live', { token: fan.token });
  assert.equal(locked.body.find((x) => x.id === id).viewers, 0);
  assert.equal((await api('GET', `/api/live/${id}/viewers`, { token: hostTok })).body.viewers.length, 0);
});
