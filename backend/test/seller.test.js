/**
 * Seller koin: admin menunjuk seller + isi stok, seller transfer koin ke user (level/VIP penerima naik).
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
const coinsOf = async (id) => Number((await db.query(`SELECT coins FROM users WHERE id = $1`, [id])).rows[0].coins);
const topupOf = async (id) => Number((await db.query(`SELECT topup_total FROM users WHERE id = $1`, [id])).rows[0].topup_total);

before(async () => {
  await db.query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
  await migrate();
  const hash = await bcrypt.hash('admin123', 4);
  await db.query(`INSERT INTO users (username, password_hash, display_name, role) VALUES ('admin', $1, 'Admin', 'admin')`, [hash]);
  server = http.createServer(createApp());
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await api('POST', '/api/auth/login', { body: { login: 'admin', password: 'admin123' } })).body.accessToken;
});

after(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await db.pool.end();
});

test('seller: hanya seller yang bisa transfer, stok dari admin, penerima naik level, riwayat tercatat', async () => {
  const s = await register('seller1');
  const u = await register('pembeli1');
  const other = await register('biasa1');
  const host = await register('hostx');
  await db.query(`UPDATE users SET role = 'host' WHERE id = $1`, [host.id]);

  // belum seller: ditolak
  assert.equal((await api('POST', '/api/seller/transfer', { token: s.token, body: { userId: u.id, amount: 100 } })).status, 403);
  assert.equal((await api('GET', '/api/me', { token: s.token })).body.isSeller, false);

  // admin: tanpa login / user biasa ditolak
  assert.equal((await api('POST', '/api/admin/sellers', { body: { userId: s.id } })).status, 401);
  assert.equal((await api('POST', '/api/admin/sellers', { token: other.token, body: { userId: s.id } })).status, 403);
  assert.equal((await api('POST', '/api/admin/sellers', { token: admin, body: { userId: host.id } })).status, 422);
  assert.equal((await api('POST', '/api/admin/sellers', { token: admin, body: { userId: s.id } })).status, 201);
  assert.equal((await api('GET', '/api/me', { token: s.token })).body.isSeller, true);

  // stok
  const st = await api('POST', `/api/admin/sellers/${s.id}/stock`, { token: admin, body: { amount: 50000, note: 'stok awal' } });
  assert.equal(st.status, 200);
  assert.equal(st.body.stock, 50000);
  assert.equal(await topupOf(s.id), 0); // stok tidak menaikkan level seller
  assert.equal(await coinsOf(s.id), 0); // stok terpisah dari saldo koin pribadi
  assert.equal((await api('GET', '/api/seller/stock', { token: s.token })).body.stock, 50000);
  assert.equal((await api('GET', '/api/me', { token: s.token })).body.sellerCoins, 50000);
  // koin pribadi seller (mis. hasil game) tidak bisa dijual
  await db.query(`UPDATE users SET coins = 999999 WHERE id = $1`, [s.id]);

  // cek tujuan
  assert.equal((await api('GET', `/api/seller/lookup/${u.id}`, { token: s.token })).body.displayName, 'pembeli1');
  assert.equal((await api('GET', `/api/seller/lookup/${host.id}`, { token: s.token })).status, 422);
  assert.equal((await api('GET', `/api/seller/lookup/999999`, { token: s.token })).status, 404);

  // transfer
  const t = await api('POST', '/api/seller/transfer', { token: s.token, body: { userId: u.id, amount: 30000 } });
  assert.equal(t.status, 201);
  assert.equal(t.body.stock, 20000);
  assert.equal(await coinsOf(s.id), 999999);
  assert.equal(await coinsOf(u.id), 30000);
  assert.equal(await topupOf(u.id), 30000);

  // saldo kurang, ke host, ke diri sendiri, jumlah tidak valid
  assert.equal((await api('POST', '/api/seller/transfer', { token: s.token, body: { userId: u.id, amount: 20001 } })).status, 402);
  assert.equal((await api('POST', '/api/seller/transfer', { token: s.token, body: { userId: host.id, amount: 10 } })).status, 422);
  assert.equal((await api('POST', '/api/seller/transfer', { token: s.token, body: { userId: s.id, amount: 10 } })).status, 400);
  assert.equal((await api('POST', '/api/seller/transfer', { token: s.token, body: { userId: u.id, amount: 0 } })).status, 400);
  assert.equal((await api('GET', '/api/seller/stock', { token: s.token })).body.stock, 20000);
  assert.equal(await coinsOf(s.id), 999999);

  const h = await api('GET', '/api/seller/history', { token: s.token });
  assert.equal(h.body.length, 1);
  assert.equal(h.body[0].to.id, u.id);
  const list = await api('GET', '/api/admin/sellers', { token: admin });
  assert.equal(list.body[0].sent, 30000);
  assert.equal((await api('GET', `/api/admin/seller-transfers?sellerId=${s.id}`, { token: admin })).body.length, 1);

  // dicabut: tidak bisa transfer lagi
  assert.equal((await api('DELETE', `/api/admin/sellers/${s.id}`, { token: admin })).status, 200);
  assert.equal((await api('POST', '/api/seller/transfer', { token: s.token, body: { userId: u.id, amount: 10 } })).status, 403);
});
