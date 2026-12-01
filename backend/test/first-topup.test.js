/**
 * Bonus top up pertama.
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

const coinsOf = async (id) => Number((await db.query(`SELECT coins FROM users WHERE id = $1`, [id])).rows[0].coins);
const topupTotal = async (id) => Number((await db.query(`SELECT topup_total FROM users WHERE id = $1`, [id])).rows[0].topup_total);
const setting = (k, v) => db.query(`INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [k, JSON.stringify(v)]);

test('top up pertama dapat bonus persen (dibatasi maks), top up berikutnya tidak; bonus tidak menambah total top up', async () => {
  const u = await register('firstuser');
  // sebelum top up: berhak
  let pk = (await api('GET', '/api/packages', { token: u.token })).body;
  assert.equal(pk.firstBonus.eligible, true);
  assert.equal(pk.firstBonus.percent, 20);
  assert.equal((await A('GET', `/api/admin/users/${u.id}/first-topup`)).body.eligible, true);

  const r1 = await A('POST', `/api/admin/users/${u.id}/coins`, { amount: 10000, bonus: true });
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  assert.equal(r1.body.bonus, 2000);
  assert.equal(await coinsOf(u.id), 12000);
  assert.equal(await topupTotal(u.id), 10000, 'bonus tidak dihitung untuk level/VIP');
  const led = (await db.query(`SELECT reason, amount FROM ledger WHERE user_id = $1 AND currency = 'coin' ORDER BY id`, [u.id])).rows.map((x) => `${x.reason}:${x.amount}`);
  assert.deepEqual(led, ['admin_topup:10000', 'first_topup_bonus:2000']);
  const nt = (await db.query(`SELECT body FROM notifications WHERE user_id = $1 AND type = 'topup'`, [u.id])).rows[0].body;
  assert.match(nt, /bonus top up pertama 2\.000 koin/);

  // top up kedua: tanpa bonus; tidak berhak lagi
  const r2 = await A('POST', `/api/admin/users/${u.id}/coins`, { amount: 10000, bonus: true });
  assert.equal(r2.body.bonus, 0);
  assert.equal(await coinsOf(u.id), 22000);
  pk = (await api('GET', '/api/packages', { token: u.token })).body;
  assert.equal(pk.firstBonus.eligible, false);
  assert.equal((await A('GET', `/api/admin/users/${u.id}/first-topup`)).body.eligible, false);
});

test('bonus dibatasi maksimal, bisa dimatikan admin per kiriman, dan dinonaktifkan lewat pengaturan', async () => {
  const cap = await register('capuser');
  assert.equal((await A('POST', `/api/admin/users/${cap.id}/coins`, { amount: 1000000, bonus: true })).body.bonus, 20000, 'dibatasi maks 20.000');

  const plain = await register('plainuser');
  assert.equal((await A('POST', `/api/admin/users/${plain.id}/coins`, { amount: 10000 })).body.bonus, 0, 'tanpa bonus: true tidak ada bonus');

  const skip = await register('skipuser');
  assert.equal((await A('POST', `/api/admin/users/${skip.id}/coins`, { amount: 10000, bonus: false })).body.bonus, 0);
  assert.equal((await api('GET', '/api/packages', { token: skip.token })).body.firstBonus.eligible, false, 'sudah top up: tidak berhak lagi');

  await setting('first_topup_bonus_percent', 0);
  const off = await register('offuser');
  assert.equal((await A('POST', `/api/admin/users/${off.id}/coins`, { amount: 10000, bonus: true })).body.bonus, 0);
  assert.equal((await api('GET', '/api/packages', { token: off.token })).body.firstBonus.eligible, false);
  await setting('first_topup_bonus_percent', 20);

  // pengurangan koin bukan top up: tidak memberi bonus dan tidak menghabiskan hak
  const sub = await register('subuser');
  await db.query(`UPDATE users SET coins = 500 WHERE id = $1`, [sub.id]);
  assert.equal((await A('POST', `/api/admin/users/${sub.id}/coins`, { amount: -100, bonus: true })).body.bonus, 0);
  assert.equal((await A('GET', `/api/admin/users/${sub.id}/first-topup`)).body.eligible, true);
  // pengaturan divalidasi
  assert.equal((await A('PATCH', '/api/admin/settings', { first_topup_bonus_percent: 500 })).status, 400);
});
