/**
 * Daftar host: tab Live (hanya yang sedang siaran) dan host teratas (penghasilan 7 hari terbesar) di urutan atas.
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

async function makeHost(name) {
  const h = await register(name);
  await api('PATCH', `/api/admin/users/${h.id}/role`, { token: admin, body: { role: 'host' } });
  await db.query(`UPDATE users SET host_status = 'approved', profile_completed = true, gender = 'female', verified = true WHERE id = $1`, [h.id]);
  return h;
}
const income = (uid, amount) =>
  db.query(`INSERT INTO ledger (user_id, currency, amount, balance_after, reason) VALUES ($1, 'diamond', $2, 0, 'gift_income')`, [uid, amount]);
const list = async (token, tab) => (await api('GET', `/api/hosts?tab=${tab}`, { token })).body;

test('host teratas di urutan atas dengan topRank; jumlahnya bisa diatur admin (0 = mati)', async () => {
  const fan = await register('fan_top');
  const a = await makeHost('host_a');
  const b = await makeHost('host_b');
  const c = await makeHost('host_c');
  const d = await makeHost('host_d');
  // penghasilan: c terbesar, lalu a, lalu b; d tanpa penghasilan
  await income(c.id, 9000);
  await income(a.id, 5000);
  await income(b.id, 100);

  const all = await list(fan.token, 'all');
  assert.deepEqual(all.slice(0, 3).map((h) => h.id), [c.id, a.id, b.id]);
  assert.deepEqual(all.slice(0, 3).map((h) => h.topRank), [1, 2, 3]);
  assert.equal(all.find((h) => h.id === d.id).topRank, null);

  // jumlah dibatasi 1: hanya c yang teratas (cache 30 detik dilewati karena nilai n berubah)
  assert.equal((await api('PATCH', '/api/admin/settings', { token: admin, body: { top_host_count: 1 } })).status, 200);
  const one = await list(fan.token, 'all');
  assert.equal(one[0].id, c.id);
  assert.equal(one[0].topRank, 1);
  assert.equal(one.filter((h) => h.topRank).length, 1);

  // dimatikan
  assert.equal((await api('PATCH', '/api/admin/settings', { token: admin, body: { top_host_count: 0 } })).status, 200);
  assert.ok((await list(fan.token, 'all')).every((h) => h.topRank === null));
  assert.equal((await api('PATCH', '/api/admin/settings', { token: admin, body: { top_host_count: 99 } })).status, 400);
  await api('PATCH', '/api/admin/settings', { token: admin, body: { top_host_count: 3 } });
});

test('tab Live: hanya host yang sedang siaran, hilang saat siaran berakhir', async () => {
  const fan = await register('fan_live');
  const rows = (await db.query(`SELECT id FROM users WHERE username IN ('host_a', 'host_d') ORDER BY username`)).rows;
  const [aId, dId] = rows.map((r) => Number(r.id));
  assert.equal((await list(fan.token, 'live')).length, 0);
  await db.query(
    `INSERT INTO live_streams (host_id, status, title, public_id, secret_hash, started_at) VALUES ($1, 'live', 'Siaran A', 'cccccccccccccc01', 'h', now()), ($2, 'live', 'Siaran D', 'cccccccccccccc02', 'h', now())`,
    [aId, dId]
  );
  const live = await list(fan.token, 'live');
  assert.deepEqual(live.map((h) => h.id).sort(), [aId, dId].sort());
  assert.ok(live.every((h) => h.liveId && h.liveTitle));
  await db.query(`UPDATE live_streams SET status = 'ended', ended_at = now() WHERE host_id = $1`, [dId]);
  const after = await list(fan.token, 'live');
  assert.deepEqual(after.map((h) => h.id), [aId]);
});
