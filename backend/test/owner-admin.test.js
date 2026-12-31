/**
 * Owner vs Admin biasa: menu uang/pengaturan hanya Owner (ditegakkan server), moderasi boleh keduanya,
 * catatan aktivitas, kelola akun admin, dan angka uang di stats disembunyikan untuk admin biasa.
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
let owner;
let staff;
let userId;

async function api(method, p, { token, body } = {}) {
  const res = await fetch(base + p, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const login = async (u, p) => (await api('POST', '/api/auth/login', { body: { login: u, password: p } })).body.accessToken;

before(async () => {
  await db.query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
  await migrate();
  const hash = await bcrypt.hash('admin123', 4);
  await db.query(`INSERT INTO users (username, password_hash, display_name, role) VALUES ('boss', $1, 'Boss', 'admin')`, [hash]);
  userId = Number((await db.query(`INSERT INTO users (username, password_hash, display_name, role, coins) VALUES ('biasa', $1, 'Biasa', 'user', 0) RETURNING id`, [hash])).rows[0].id);
  server = http.createServer(createApp());
  realtime.attach(server);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = await login('boss', 'admin123');
});

after(async () => {
  await new Promise((r) => server.close(r));
  realtime.close && realtime.close();
  await db.pool.end();
});

test('admin yang sudah ada otomatis Owner; whoami benar', async () => {
  const w = await api('GET', '/api/admin/whoami', { token: owner });
  assert.equal(w.body.isOwner, true);
});

test('Owner membuat admin biasa; username dobel ditolak; password pendek ditolak', async () => {
  const bad = await api('POST', '/api/admin/admins', { token: owner, body: { username: 'staf1', password: 'pendek' } });
  assert.equal(bad.status, 400);
  const r = await api('POST', '/api/admin/admins', { token: owner, body: { username: 'staf1', password: 'rahasia123', displayName: 'Staf' } });
  assert.equal(r.status, 201);
  assert.equal(r.body.isOwner, false);
  assert.equal((await api('POST', '/api/admin/admins', { token: owner, body: { username: 'staf1', password: 'rahasia123' } })).status, 409);
  staff = await login('staf1', 'rahasia123');
  assert.ok(staff);
  assert.equal((await api('GET', '/api/admin/whoami', { token: staff })).body.isOwner, false);
});

test('admin biasa ditolak di semua menu uang/pengaturan (403 OWNER_ONLY)', async () => {
  const blocked = [
    ['POST', `/api/admin/users/${userId}/coins`, { amount: 1000 }],
    ['POST', `/api/admin/users/${userId}/diamonds`, { amount: 10 }],
    ['PATCH', `/api/admin/users/${userId}/role`, { role: 'host' }],
    ['POST', `/api/admin/users/${userId}/reset-password`, {}],
    ['PATCH', '/api/admin/settings', { host_share: 0.5 }],
    ['PATCH', '/api/admin/settings', { host_new_days: 5, coin_price_idr: 1 }],
    ['GET', '/api/admin/withdrawals'],
    ['POST', '/api/admin/withdrawals/1/pay', {}],
    ['GET', '/api/admin/packages'],
    ['POST', '/api/admin/packages', {}],
    ['GET', '/api/admin/coin-log'],
    ['GET', '/api/admin/diamond-log'],
    ['GET', '/api/admin/margin'],
    ['POST', '/api/admin/jackpot/pool', { amount: 1 }],
    ['GET', '/api/admin/lucky'],
    ['GET', '/api/admin/jackpot'],
    ['GET', '/api/admin/apk'],
    ['GET', '/api/admin/admins'],
    ['POST', '/api/admin/admins', { username: 'x1x', password: 'rahasia123' }],
    ['GET', '/api/admin/audit'],
  ];
  for (const [m, p, body] of blocked) {
    const r = await api(m, p, { token: staff, body });
    assert.equal(r.status, 403, `${m} ${p}`);
    assert.equal(r.body.error.code, 'OWNER_ONLY', `${m} ${p}`);
  }
  // saldo tidak berubah
  assert.equal(Number((await db.query(`SELECT coins FROM users WHERE id = $1`, [userId])).rows[0].coins), 0);
});

test('admin biasa tetap bisa moderasi; Owner bisa semua', async () => {
  for (const p of ['/api/admin/users', '/api/admin/reports', '/api/admin/verifications', '/api/admin/moments', '/api/admin/live', '/api/admin/banners', '/api/admin/feedback']) {
    assert.equal((await api('GET', p, { token: staff })).status, 200, p);
  }
  assert.equal((await api('PATCH', `/api/admin/users/${userId}/status`, { token: staff, body: { status: 'suspended' } })).status, 200);
  assert.equal((await api('PATCH', `/api/admin/users/${userId}/status`, { token: staff, body: { status: 'active' } })).status, 200);
  const c = await api('POST', `/api/admin/users/${userId}/coins`, { token: owner, body: { amount: 5000 } });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.equal((await api('GET', '/api/admin/settings', { token: owner })).status, 200);
});

test('admin biasa: Agency, Gift, Efek VIP, Laporan, Gaji pokok host, dan Pengaturan Host & Beranda boleh', async () => {
  for (const p of ['/api/admin/agencies', '/api/admin/gifts', '/api/admin/vip-effects', '/api/admin/reports', '/api/admin/salary', '/api/admin/salary-levels']) {
    assert.equal((await api('GET', p, { token: staff })).status, 200, p);
  }
  const g = await api('GET', '/api/admin/settings', { token: staff });
  assert.equal(g.status, 200);
  assert.ok('host_new_days' in g.body && 'host_share' in g.body);
  assert.ok(!('coin_price_idr' in g.body) && !('withdraw_usd_idr' in g.body) && !('slots_max_win' in g.body));
  const ok = await api('PATCH', '/api/admin/settings', { token: staff, body: { host_new_days: 9 } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal((await api('GET', '/api/admin/settings', { token: owner })).body.host_new_days, 9);
  const a = await api('POST', '/api/admin/agencies', { token: staff, body: { name: 'Agency Uji', commissionRate: 0.05 } });
  assert.equal(a.status, 201, JSON.stringify(a.body));
});

test('stats: admin biasa tidak melihat angka uang', async () => {
  const s = await api('GET', '/api/admin/stats', { token: staff });
  assert.equal(s.status, 200);
  assert.equal(s.body.restricted, true);
  assert.equal(s.body.coinsInWallets, 0);
  assert.deepEqual(s.body.platformEarnings, {});
  const o = await api('GET', '/api/admin/stats', { token: owner });
  assert.equal(o.body.restricted, false);
  assert.equal(o.body.coinsInWallets, 5000);
});

test('catatan aktivitas: aksi tercatat (termasuk yang ditolak), password disamarkan', async () => {
  await new Promise((r) => setTimeout(r, 300));
  const a = await api('GET', '/api/admin/audit', { token: owner });
  assert.equal(a.status, 200);
  const rows = a.body;
  const coins = rows.find((r) => r.path.endsWith('/coins') && r.username === 'boss');
  assert.ok(coins && coins.status === 200);
  const denied = rows.find((r) => r.username === 'staf1' && r.path.endsWith('/coins'));
  assert.ok(denied && denied.status === 403);
  const created = rows.find((r) => r.path === '/api/admin/admins' && r.method === 'POST' && r.status === 201);
  assert.ok(created && !/rahasia123/.test(created.detail) && /\*\*\*/.test(created.detail));
  assert.ok(!rows.some((r) => r.method === 'GET'));
});

test('kelola admin: tidak bisa ubah/nonaktifkan diri sendiri; nonaktif mencabut akses; naikkan jadi Owner', async () => {
  const list = (await api('GET', '/api/admin/admins', { token: owner })).body;
  const boss = list.find((x) => x.username === 'boss');
  const staf = list.find((x) => x.username === 'staf1');
  assert.equal((await api('PATCH', `/api/admin/admins/${boss.id}`, { token: owner, body: { isOwner: false } })).status, 400);
  assert.equal((await api('PATCH', `/api/admin/admins/${boss.id}`, { token: owner, body: { status: 'suspended' } })).status, 400);
  assert.equal((await api('PATCH', `/api/admin/admins/${userId}`, { token: owner, body: { status: 'suspended' } })).status, 404);
  // naikkan jadi Owner -> langsung bisa akses menu uang
  assert.equal((await api('PATCH', `/api/admin/admins/${staf.id}`, { token: owner, body: { isOwner: true } })).status, 200);
  assert.equal((await api('GET', '/api/admin/coin-log', { token: staff })).status, 200);
  // turunkan lagi dan nonaktifkan
  assert.equal((await api('PATCH', `/api/admin/admins/${staf.id}`, { token: owner, body: { isOwner: false } })).status, 200);
  assert.equal((await api('GET', '/api/admin/coin-log', { token: staff })).status, 403);
  assert.equal((await api('PATCH', `/api/admin/admins/${staf.id}`, { token: owner, body: { status: 'suspended' } })).status, 200);
  assert.equal((await api('GET', '/api/admin/whoami', { token: staff })).status, 403);
});

test('pengguna biasa tidak bisa memanggil API admin', async () => {
  const u = await login('biasa', 'admin123');
  assert.equal((await api('GET', '/api/admin/whoami', { token: u })).status, 403);
});
