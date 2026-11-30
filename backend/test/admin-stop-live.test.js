/**
 * Admin menghentikan live: alasan, larangan siaran sementara, pencabutan.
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

test('admin menghentikan live: host menerima alasan, larangan siaran sementara, bisa dicabut', async () => {
  const host = await makeHost('hostban');
  const tok = await login('hostban');
  const a = await api('POST', '/api/live/start', { token: tok, body: {} });
  assert.equal(a.status, 201, JSON.stringify(a.body));
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [a.body.id]);

  const sock = await new Promise((resolve, reject) => {
    const s = ioClient(base, { auth: { token: tok }, transports: ['websocket'] });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
  const got = [];
  sock.on('live:ended', (e) => got.push(e));

  const r = await A('POST', `/api/admin/live/${a.body.id}/end`, { note: 'Menyebut nomor kontak', banMinutes: 60 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(got.length, 1);
  assert.equal(got[0].reason, 'admin');
  assert.equal(got[0].note, 'Menyebut nomor kontak');
  const st = (await db.query(`SELECT status, ended_reason, ended_note FROM live_streams WHERE id = $1`, [a.body.id])).rows[0];
  assert.equal(st.status, 'ended');
  assert.equal(st.ended_reason, 'admin');
  assert.equal(st.ended_note, 'Menyebut nomor kontak');
  const lst = (await A('GET', '/api/admin/live')).body.find((x) => x.id === a.body.id);
  assert.equal(lst.endedNote, 'Menyebut nomor kontak');

  // dilarang siaran lagi
  const again = await api('POST', '/api/live/start', { token: tok, body: {} });
  assert.equal(again.status, 403);
  assert.equal(again.body.error.code, 'LIVE_BANNED');
  assert.match(again.body.error.message, /dilarang siaran sampai/);
  // dicabut
  assert.equal((await A('POST', `/api/admin/users/${host.id}/live-unban`)).status, 200);
  assert.equal((await api('POST', '/api/live/start', { token: tok, body: {} })).status, 201);
  sock.close();
});

test('henti tanpa larangan: host boleh langsung live lagi; siaran yang sudah berakhir ditolak', async () => {
  const host = await makeHost('hostnoban');
  const tok = await login('hostnoban');
  const a = await api('POST', '/api/live/start', { token: tok, body: {} });
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [a.body.id]);
  assert.equal((await A('POST', `/api/admin/live/${a.body.id}/end`, {})).status, 200);
  assert.equal((await A('POST', `/api/admin/live/${a.body.id}/end`, {})).status, 404);
  assert.equal((await api('POST', '/api/live/start', { token: tok, body: {} })).status, 201);
  assert.equal((await A('POST', `/api/admin/live/${a.body.id}/end`, { banMinutes: -5 })).status, 400);
});
