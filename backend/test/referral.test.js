/**
 * Kode undangan (referral).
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
const setting = (k, v) => db.query(`INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [k, JSON.stringify(v)]);

test('kode undangan: kode stabil, teman memakai kode sekali dan dapat koin sambutan; aturan penolakan', async () => {
  const a = await register('refA');
  const i1 = (await api('GET', '/api/referral', { token: a.token })).body;
  assert.match(i1.code, /^[A-HJ-NP-Z2-9]{7}$/);
  assert.equal(i1.invited, 0);
  assert.equal((await api('GET', '/api/referral', { token: a.token })).body.code, i1.code, 'kode tetap sama');

  const b = await register('refB');
  assert.equal((await api('GET', '/api/referral', { token: b.token })).body.canRedeem, true);
  // kode sendiri / kode ngawai ditolak
  assert.equal((await api('POST', '/api/referral/redeem', { token: a.token, body: { code: i1.code } })).status, 400);
  assert.equal((await api('POST', '/api/referral/redeem', { token: b.token, body: { code: 'ZZZZZZZ' } })).status, 400);
  // kode dipakai (huruf kecil dan spasi diterima)
  const before = await coinsOf(b.id);
  const r = await api('POST', '/api/referral/redeem', { token: b.token, body: { code: ' ' + i1.code.toLowerCase() + ' ' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.welcome, 500);
  assert.equal((await coinsOf(b.id)) - before, 500);
  const ib = (await api('GET', '/api/referral', { token: b.token })).body;
  assert.equal(ib.canRedeem, false);
  assert.equal(ib.referredBy.name, 'refA');
  assert.equal((await api('GET', '/api/referral', { token: a.token })).body.invited, 1);
  // sekali saja
  const again = await api('POST', '/api/referral/redeem', { token: b.token, body: { code: i1.code } });
  assert.equal(again.status, 409);
  assert.equal(again.body.error.code, 'ALREADY_REDEEMED');

  // sudah pernah top up: terlambat; sudah lewat batas hari: terlambat; host tidak boleh
  const c = await register('refC');
  await db.query(`UPDATE users SET topup_total = 1000 WHERE id = $1`, [c.id]);
  assert.equal((await api('POST', '/api/referral/redeem', { token: c.token, body: { code: i1.code } })).status, 409);
  const d = await register('refD');
  await db.query(`UPDATE users SET created_at = now() - interval '30 days' WHERE id = $1`, [d.id]);
  assert.equal((await api('POST', '/api/referral/redeem', { token: d.token, body: { code: i1.code } })).status, 409);
  const host = await register('refHost');
  await A('PATCH', `/api/admin/users/${host.id}/role`, { role: 'host' });
  assert.equal((await api('POST', '/api/referral/redeem', { token: host.token, body: { code: i1.code } })).status, 403);
});

test('pengundang dibayar saat teman top up pertama (>= minimal), sekali saja, dibatasi maksimal per pengundang', async () => {
  const a = await register('payA');
  const code = (await api('GET', '/api/referral', { token: a.token })).body.code;
  const friends = [];
  for (const n of ['payB', 'payC', 'payD']) {
    const f = await register(n);
    await api('POST', '/api/referral/redeem', { token: f.token, body: { code } });
    friends.push(f);
  }
  const base = await coinsOf(a.id);
  // top up pertama di bawah minimal 10.000: tidak ada hadiah (dan tidak akan ada, karena bukan top up pertama lagi)
  await A('POST', `/api/admin/users/${friends[2].id}/coins`, { amount: 5000 });
  assert.equal(await coinsOf(a.id), base);

  // top up pertama 20.000: pengundang dapat 1.000 koin + notifikasi + catatan
  await A('POST', `/api/admin/users/${friends[0].id}/coins`, { amount: 20000 });
  assert.equal((await coinsOf(a.id)) - base, 1000);
  assert.equal((await db.query(`SELECT COUNT(*)::int AS n FROM ledger WHERE user_id = $1 AND reason = 'referral_reward'`, [a.id])).rows[0].n, 1);
  assert.match((await db.query(`SELECT body FROM notifications WHERE user_id = $1 AND title = 'Hadiah undangan'`, [a.id])).rows[0].body, /1\.000 koin hadiah/);
  // top up kedua teman yang sama: tidak membayar lagi
  await A('POST', `/api/admin/users/${friends[0].id}/coins`, { amount: 20000 });
  assert.equal((await coinsOf(a.id)) - base, 1000);
  const info = (await api('GET', '/api/referral', { token: a.token })).body;
  assert.equal(info.invited, 3);
  assert.equal(info.toppedUp, 1);
  assert.equal(info.earnedCoins, 1000);

  // batas maksimal hadiah per pengundang
  await setting('referral_max_rewards', 1);
  await A('POST', `/api/admin/users/${friends[1].id}/coins`, { amount: 20000 });
  assert.equal((await coinsOf(a.id)) - base, 1000, 'batas tercapai: tidak ada hadiah kedua');
  await setting('referral_max_rewards', 50);
});

test('pengaturan kode undangan divalidasi; hadiah 0 menonaktifkan', async () => {
  assert.equal((await A('PATCH', '/api/admin/settings', { referral_reward_referee: -5 })).status, 400);
  assert.equal((await A('PATCH', '/api/admin/settings', { referral_redeem_days: 999 })).status, 400);
  await setting('referral_reward_referee', 0);
  const a = await register('zeroA');
  const code = (await api('GET', '/api/referral', { token: a.token })).body.code;
  const f = await register('zeroB');
  const r = await api('POST', '/api/referral/redeem', { token: f.token, body: { code } });
  assert.equal(r.body.welcome, 0);
  assert.equal(await coinsOf(f.id), 0);
  await setting('referral_reward_referee', 500);
});
