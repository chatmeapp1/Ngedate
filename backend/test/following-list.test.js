/**
 * Daftar host yang diikuti: GET /api/users/following.
 * PERINGATAN: database di DATABASE_URL akan DIKOSONGKAN.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');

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
  return { id: Number(r.body.user.id), token: r.body.accessToken };
};
const mkHost = async (name) => {
  const u = await db.query(`INSERT INTO users (username, password_hash, display_name, role, status) VALUES ($1, 'x', $2, 'host', 'active') RETURNING id`, [name, name]);
  return Number(u.rows[0].id);
};

before(async () => {
  await db.query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
  await migrate();
  server = http.createServer(createApp());
  realtime.attach(server);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await db.pool.end();
});

test('daftar diikuti: hanya host aktif, yang live lebih dulu, yang diblokir tidak tampil, kosong = []', async () => {
  const me = await register('pengikut');
  assert.deepEqual((await api('GET', '/api/users/following', { token: me.token })).body, []);
  const a = await mkHost('hosta');
  const b = await mkHost('hostb');
  const c = await mkHost('hostc');
  const plain = await register('biasa');
  for (const id of [a, b, c, plain.id]) await api('POST', `/api/users/${id}/follow`, { token: me.token });
  await db.query(`INSERT INTO live_streams (host_id, public_id, secret_hash, status, started_at) VALUES ($1, 'follow000000001', 'h', 'live', now())`, [a]);
  // b diikuti paling akhir
  let r = await api('GET', '/api/users/following', { token: me.token });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.map((x) => x.id), [a, c, b], 'live dulu, lalu terbaru diikuti');
  assert.ok(r.body[0].liveId);
  assert.equal(r.body[1].liveId, null);
  assert.ok(!r.body.some((x) => x.id === plain.id), 'pengguna biasa bukan host');
  // blokir
  await api('POST', '/api/blocks', { token: me.token, body: { userId: c } });
  r = await api('GET', '/api/users/following', { token: me.token });
  assert.deepEqual(r.body.map((x) => x.id), [a, b]);
  // berhenti mengikuti
  await api('DELETE', `/api/users/${a}/follow`, { token: me.token });
  r = await api('GET', '/api/users/following', { token: me.token });
  assert.deepEqual(r.body.map((x) => x.id), [b]);
  // tanpa login
  assert.equal((await api('GET', '/api/users/following')).status, 401);
});
