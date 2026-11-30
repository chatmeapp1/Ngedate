/**
 * Gift khusus VIP: hanya pengguna dengan level VIP minimum yang boleh mengirim.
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

test('gift khusus VIP ditolak untuk non-VIP (chat dan live), diterima setelah VIP', async () => {
  const host = await makeHost('hostvip');
  const fan = await register('fanvip');
  await db.query(`UPDATE users SET coins = 100000 WHERE id = $1`, [fan.id]);
  const gid = Number((await db.query(`INSERT INTO gifts (name, price, icon) VALUES ('Mahkota', 1000, '👑') RETURNING id`)).rows[0].id);
  // admin menandai VIP 2
  assert.equal((await A('PATCH', `/api/admin/gifts/${gid}`, { vipMin: 2 })).status, 200);
  const list = (await api('GET', '/api/gifts', { token: fan.token })).body;
  assert.equal(list.find((g) => g.id === gid).vipMin, 2);
  assert.equal((await A('PATCH', `/api/admin/gifts/${gid}`, { vipMin: 9 })).status, 400);

  const conv = (await api('POST', '/api/conversations', { token: fan.token, body: { hostId: host.id } })).body.id;
  const r1 = await api('POST', `/api/conversations/${conv}/gifts`, { token: fan.token, body: { giftId: gid, count: 1 } });
  assert.equal(r1.status, 403);
  assert.equal(r1.body.error.code, 'VIP_REQUIRED');
  assert.equal(Number((await db.query(`SELECT coins FROM users WHERE id = $1`, [fan.id])).rows[0].coins), 100000, 'tidak dipotong');

  const tok = (await api('POST', '/api/auth/login', { body: { login: 'hostvip', password: 'rahasia123' } })).body.accessToken;
  const a = await api('POST', '/api/live/start', { token: tok, body: {} });
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [a.body.id]);
  const r2 = await api('POST', `/api/live/${a.body.id}/gift`, { token: fan.token, body: { giftId: gid, count: 1 } });
  assert.equal(r2.status, 403);
  assert.equal(r2.body.error.code, 'VIP_REQUIRED');

  // jadi VIP (total top up besar) -> boleh
  await db.query(`UPDATE users SET topup_total = 1000000000 WHERE id = $1`, [fan.id]);
  assert.equal((await api('POST', `/api/conversations/${conv}/gifts`, { token: fan.token, body: { giftId: gid, count: 1 } })).status, 201);
  assert.equal((await api('POST', `/api/live/${a.body.id}/gift`, { token: fan.token, body: { giftId: gid, count: 1 } })).status, 201);
  // tanpa tanda VIP: semua boleh
  await A('PATCH', `/api/admin/gifts/${gid}`, { vipMin: 0 });
  await db.query(`UPDATE users SET topup_total = 0 WHERE id = $1`, [fan.id]);
  assert.equal((await api('POST', `/api/conversations/${conv}/gifts`, { token: fan.token, body: { giftId: gid, count: 1 } })).status, 201);
});
