/**
 * Chat gratis antar sesama host yang sudah verifikasi akun.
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

const mkHost = async (name, verified) => {
  const h = await register(name);
  await api('PATCH', `/api/admin/users/${h.id}/role`, { token: admin, body: { role: 'host' } });
  await db.query(`UPDATE users SET host_status = 'approved', profile_completed = true, gender = 'female', verified = $2 WHERE id = $1`, [h.id, verified]);
  await db.query(`UPDATE host_profiles SET chat_price = 500 WHERE user_id = $1`, [h.id]);
  return h;
};

test('sesama host terverifikasi: chat gratis dua arah, satu percakapan, tanpa gift/koin', async () => {
  const a = await mkHost('hostva', true);
  const b = await mkHost('hostvb', true);
  await db.query(`UPDATE users SET coins = 1000 WHERE id = ANY($1::bigint[])`, [[a.id, b.id]]);

  const c = await api('POST', '/api/conversations', { token: a.token, body: { hostId: b.id } });
  assert.equal(c.status, 200);
  const m1 = await api('POST', `/api/conversations/${c.body.id}/messages`, { token: a.token, body: { body: 'Halo kak, salam kenal' } });
  assert.equal(m1.status, 201);
  assert.equal(m1.body.message.price, 0);
  assert.equal(m1.body.message.paymentStatus, 'free');
  // koin tidak berkurang, walau tarif chat host B 500
  assert.equal(Number((await db.query(`SELECT coins FROM users WHERE id = $1`, [a.id])).rows[0].coins), 1000);

  // B membalas, banyak pesan tanpa batas tunggu balasan
  const r = await api('POST', `/api/conversations/${c.body.id}/messages`, { token: b.token, body: { body: 'Halo juga' } });
  assert.equal(r.status, 201);
  for (let i = 0; i < 6; i++) assert.equal((await api('POST', `/api/conversations/${c.body.id}/messages`, { token: b.token, body: { body: 'pesan ' + i } })).status, 201);

  // B membuka dari sisinya: percakapan yang sama
  const back = await api('POST', '/api/conversations', { token: b.token, body: { hostId: a.id } });
  assert.equal(back.status, 200);
  assert.equal(back.body.id, c.body.id);

  // gift ditolak
  const g = (await db.query(`INSERT INTO gifts (name, price, icon) VALUES ('Mawar', 100, '🌹') RETURNING id`)).rows[0].id;
  assert.equal((await api('POST', `/api/conversations/${c.body.id}/gifts`, { token: a.token, body: { giftId: g } })).status, 403);
});

test('host belum verifikasi tidak bisa chat sesama host', async () => {
  const a = await mkHost('hostua', false);
  const b = await mkHost('hostub', true);
  assert.equal((await api('POST', '/api/conversations', { token: a.token, body: { hostId: b.id } })).status, 403);
  const c = await mkHost('hostvc', true);
  const d = await mkHost('hostud', false);
  assert.equal((await api('POST', '/api/conversations', { token: c.token, body: { hostId: d.id } })).status, 403);
});
