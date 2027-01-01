/**
 * Admin: tombol Setujui host untuk host yang masih pending.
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




test('admin menyetujui host pending dari kartu pengguna; verifikasi menunggu ikut disetujui', async () => {
  const a = await register('hostpending1');
  const b = await register('hostpending2');
  await db.query(`UPDATE users SET role = 'host', host_status = 'pending', gender = 'female' WHERE id = ANY($1::bigint[])`, [[a.id, b.id]]);
  const ch = await db.query(`INSERT INTO verification_challenges (user_id, steps, expires_at, used) VALUES ($1, '{}', now(), true) RETURNING id`, [b.id]);
  await db.query(`INSERT INTO verifications (user_id, challenge_id, steps, photo_urls, status) VALUES ($1, $2, '{}', '{}', 'pending')`, [b.id, ch.rows[0].id]);

  const r1 = await A('POST', `/api/admin/users/${a.id}/approve-host`);
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  assert.equal(r1.body.verified, false);
  const r2 = await A('POST', `/api/admin/users/${b.id}/approve-host`);
  assert.equal(r2.body.verified, true);
  const rows = (await db.query(`SELECT id, host_status, verified FROM users WHERE id = ANY($1::bigint[]) ORDER BY id`, [[a.id, b.id]])).rows;
  assert.deepEqual(rows.map((x) => [x.host_status, x.verified]), [['approved', false], ['approved', true]]);
  assert.equal((await db.query(`SELECT status FROM verifications WHERE user_id = $1`, [b.id])).rows[0].status, 'approved');
  // sudah disetujui / bukan host: ditolak
  assert.equal((await A('POST', `/api/admin/users/${a.id}/approve-host`)).status, 404);
  const u = await register('penggunabiasa');
  assert.equal((await A('POST', `/api/admin/users/${u.id}/approve-host`)).status, 404);
  // pengguna biasa tidak boleh
  assert.equal((await api('POST', `/api/admin/users/${a.id}/approve-host`, { token: u.token })).status, 403);
});
