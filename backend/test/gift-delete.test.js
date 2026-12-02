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


test('hapus gift: yang belum dipakai dihapus penuh; yang punya riwayat hanya dinonaktifkan', async () => {
  const unused = (await A('POST', '/api/admin/gifts', { name: 'Tak terpakai', price: 100, icon: '🎈' })).body;
  const used = (await A('POST', '/api/admin/gifts', { name: 'Sudah dipakai', price: 100, icon: '🌹' })).body;
  assert.ok(unused.id && used.id);

  // gift yang pernah dikirim di obrolan punya riwayat
  const host = await makeHost('hostdel');
  const fan = await register('fandel');
  await db.query(`UPDATE users SET coins = 10000 WHERE id = $1`, [fan.id]);
  const conv = (await api('POST', '/api/conversations', { token: fan.token, body: { hostId: host.id } })).body;
  assert.equal((await api('POST', `/api/conversations/${conv.id}/gifts`, { token: fan.token, body: { giftId: used.id, count: 1 } })).status, 201);

  const d1 = await A('DELETE', `/api/admin/gifts/${unused.id}`);
  assert.equal(d1.status, 200);
  assert.equal(d1.body.mode, 'deleted');
  assert.equal((await db.query(`SELECT 1 FROM gifts WHERE id = $1`, [unused.id])).rowCount, 0);

  const d2 = await A('DELETE', `/api/admin/gifts/${used.id}`);
  assert.equal(d2.status, 200);
  assert.equal(d2.body.mode, 'deactivated');
  const row = (await db.query(`SELECT active FROM gifts WHERE id = $1`, [used.id])).rows[0];
  assert.equal(row.active, false); // riwayat tetap utuh
  assert.equal((await db.query(`SELECT 1 FROM messages WHERE type = 'gift'`)).rowCount, 1);

  assert.equal((await A('DELETE', `/api/admin/gifts/${unused.id}`)).status, 404);
  assert.equal((await api('DELETE', `/api/admin/gifts/${used.id}`, { token: fan.token })).status, 403);
});
