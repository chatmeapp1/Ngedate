/**
 * Pengumuman host di layar live.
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

test('pengumuman host: tampil ke semua di room, ikut di detail untuk penonton baru, bisa dihapus, kedaluwarsa, hanya host pemilik', async () => {
  const host = await makeHost('hostnote');
  const tok = await login('hostnote');
  const viewer = await register('viewnote');
  const a = await api('POST', '/api/live/start', { token: tok, body: {} });
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [a.body.id]);
  const sock = await new Promise((resolve, reject) => {
    const s = ioClient(base, { auth: { token: viewer.token }, transports: ['websocket'] });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
  await new Promise((r) => sock.emit('live:join', { id: a.body.id, fresh: true }, r));
  const got = [];
  sock.on('live:note', (e) => got.push(e));

  const r = await api('PUT', `/api/live/${a.body.id}/note`, { token: tok, body: { text: '🚻 Ke toilet sebentar' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(got.length, 1);
  assert.equal(got[0].note.text, '🚻 Ke toilet sebentar');
  assert.ok(new Date(got[0].note.until) > new Date());
  // penonton yang baru masuk melihatnya lewat detail
  let det = (await api('GET', `/api/live/${a.body.id}`, { token: viewer.token })).body;
  assert.equal(det.note.text, '🚻 Ke toilet sebentar');

  // dibatasi 40 karakter; nomor HP/link ditolak; penonton tidak boleh mengubah
  const long = await api('PUT', `/api/live/${a.body.id}/note`, { token: tok, body: { text: 'x'.repeat(100) } });
  assert.equal(long.body.note.text.length, 40);
  assert.equal((await api('PUT', `/api/live/${a.body.id}/note`, { token: tok, body: { text: 'hubungi 081234567890' } })).status, 422);
  assert.equal((await api('PUT', `/api/live/${a.body.id}/note`, { token: viewer.token, body: { text: 'hai' } })).status, 404);

  // kedaluwarsa: detail tidak lagi memuatnya
  await db.query(`UPDATE live_streams SET note_until = now() - interval '1 minute' WHERE id = $1`, [a.body.id]);
  det = (await api('GET', `/api/live/${a.body.id}`, { token: viewer.token })).body;
  assert.equal(det.note, null);

  // hapus dengan teks kosong: event dengan note null
  await api('PUT', `/api/live/${a.body.id}/note`, { token: tok, body: { text: 'Kembali 5 menit' } });
  const clear = await api('PUT', `/api/live/${a.body.id}/note`, { token: tok, body: { text: '' } });
  assert.equal(clear.body.note, null);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(got[got.length - 1].note, null);
  assert.equal((await api('GET', `/api/live/${a.body.id}`, { token: viewer.token })).body.note, null);
  sock.close();
});
