/**
 * Host memblokir penonton dari room live.
 * PERINGATAN: database di DATABASE_URL akan DIKOSONGKAN.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const bcrypt = require('bcryptjs');

process.env.NODE_ENV = 'test';
process.env.LIVE_MEDIA_API = '';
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
async function makeHost(name) {
  const h = await register(name);
  await api('PATCH', `/api/admin/users/${h.id}/role`, { token: admin, body: { role: 'host' } });
  await db.query(`UPDATE users SET host_status = 'approved', profile_completed = true, gender = 'female', verified = true WHERE id = $1`, [h.id]);
  return h;
}
function connect(token) {
  const { io } = require('socket.io-client');
  return new Promise((resolve, reject) => {
    const s = io(base, { auth: { token }, transports: ['websocket'] });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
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

test('host blokir penonton: dikeluarkan dari room, tidak bisa masuk lagi, buka blokir bisa masuk', async () => {
  const host = await makeHost('hostblok');
  const other = await makeHost('hostlain');
  const fan = await register('fan_rusuh');
  const a = await api('POST', '/api/live/start', { token: host.token, body: {} });
  const id = a.body.id;
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [id]);

  const sf = await connect(fan.token);
  const j = await new Promise((r) => sf.emit('live:join', { id, fresh: true }, r));
  assert.equal(j.ok, true);
  assert.ok(realtime.liveViewerIds(id).includes(fan.id));

  // bukan host / bukan pemilik siaran ditolak
  assert.equal((await api('POST', `/api/live/${id}/block`, { token: fan.token, body: { userId: host.id } })).status, 403);
  assert.equal((await api('POST', `/api/live/${id}/block`, { token: other.token, body: { userId: fan.id } })).status, 403);

  const kicked = new Promise((r) => sf.once('live:blocked', r));
  const b = await api('POST', `/api/live/${id}/block`, { token: host.token, body: { userId: fan.id } });
  assert.equal(b.status, 201);
  assert.deepEqual(await kicked, { id });
  assert.ok(!realtime.liveViewerIds(id).includes(fan.id));

  // tidak bisa masuk / membuka / chat lagi
  assert.equal((await new Promise((r) => sf.emit('live:join', { id, fresh: true }, r))).ok, false);
  assert.equal((await api('GET', `/api/live/${id}`, { token: fan.token })).status, 404);
  assert.notEqual((await api('POST', `/api/live/${id}/chat`, { token: fan.token, body: { body: 'halo' } })).status, 201);

  // buka blokir: bisa masuk lagi
  assert.equal((await api('DELETE', `/api/blocks/${fan.id}`, { token: host.token })).status, 200);
  assert.equal((await new Promise((r) => sf.emit('live:join', { id, fresh: true }, r))).ok, true);
  assert.equal((await api('GET', `/api/live/${id}`, { token: fan.token })).status, 200);
  sf.close();
});
