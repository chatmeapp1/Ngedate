/**
 * Hapus pesan yang sudah dibaca (sembunyikan percakapan per sisi).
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

test('hapus yang sudah dibaca: hanya yang terbaca & tanpa pesan tertahan, per sisi, muncul lagi saat ada pesan baru', async () => {
  const host = await register('hostclr');
  await api('PATCH', `/api/admin/users/${host.id}/role`, { token: admin, body: { role: 'host' } });
  await db.query(`UPDATE users SET host_status = 'approved', profile_completed = true, gender = 'female' WHERE id = $1`, [host.id]);
  await db.query(`UPDATE host_profiles SET chat_price = 0 WHERE user_id = $1`, [host.id]);
  const u1 = await register('userclr1');
  const u2 = await register('userclr2');
  await db.query(`UPDATE users SET coins = 5000 WHERE id = ANY($1::bigint[])`, [[u1.id, u2.id]]);
  const c1 = (await api('POST', '/api/conversations', { token: u1.token, body: { hostId: host.id } })).body;
  const c2 = (await api('POST', '/api/conversations', { token: u2.token, body: { hostId: host.id } })).body;
  await api('POST', `/api/conversations/${c1.id}/messages`, { token: u1.token, body: { body: 'pesan satu' } });
  await api('POST', `/api/conversations/${c2.id}/messages`, { token: u2.token, body: { body: 'pesan dua' } });

  // host membaca percakapan 1 saja
  await api('POST', `/api/conversations/${c1.id}/read`, { token: host.token });
  const r = await api('POST', '/api/conversations/clear-read', { token: host.token });
  assert.equal(r.status, 200);
  assert.equal(r.body.cleared, 1);
  const list = (await api('GET', '/api/conversations', { token: host.token })).body;
  assert.deepEqual(list.map((x) => x.id), [c2.id]); // yang belum dibaca tetap ada
  // pengguna 1 masih melihat percakapannya & isinya
  assert.equal((await api('GET', '/api/conversations', { token: u1.token })).body.length, 1);
  assert.equal((await api('GET', `/api/conversations/${c1.id}/messages`, { token: u1.token })).body.length, 1);
  // riwayat lama tidak tampil lagi bagi host
  assert.equal((await api('GET', `/api/conversations/${c1.id}/messages`, { token: host.token })).body.length, 0);

  // pesan baru memunculkan lagi, tanpa riwayat lama
  await api('POST', `/api/conversations/${c1.id}/messages`, { token: u1.token, body: { body: 'pesan baru' } });
  assert.equal((await api('GET', '/api/conversations', { token: host.token })).body.length, 2);
  const msgs = (await api('GET', `/api/conversations/${c1.id}/messages`, { token: host.token })).body;
  assert.deepEqual(msgs.map((m) => m.body), ['pesan baru']);

  // pesan berbayar yang masih tertahan tidak ikut dihapus
  await db.query(`UPDATE host_profiles SET chat_price = 100 WHERE user_id = $1`, [host.id]);
  await api('POST', `/api/conversations/${c2.id}/messages`, { token: u2.token, body: { body: 'berbayar' } });
  await api('POST', `/api/conversations/${c2.id}/read`, { token: host.token });
  await api('POST', `/api/conversations/${c1.id}/read`, { token: host.token });
  const r2 = await api('POST', '/api/conversations/clear-read', { token: host.token });
  assert.equal(r2.body.cleared, 1); // c1 saja; c2 punya pesan tertahan
  assert.deepEqual((await api('GET', '/api/conversations', { token: host.token })).body.map((x) => x.id), [c2.id]);
  assert.equal((await api('POST', '/api/conversations/clear-read')).status, 401);
});
