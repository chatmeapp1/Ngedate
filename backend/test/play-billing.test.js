/**
 * Top up versi Google Play: token pembelian diperiksa ke Google (di tes: tiruan), koin masuk sekali per token.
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
const googlePlay = require('../src/services/googlePlay');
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




// Tiruan server Google: token -> data pembelian
const fake = new Map();
const consumed = [];
googlePlay.getPurchase = async (productId, token) => fake.get(`${productId}|${token}`) || null;
googlePlay.consume = async (productId, token) => { consumed.push(token); };
const coinsOf = async (id) => Number((await db.query(`SELECT coins FROM users WHERE id = $1`, [id])).rows[0].coins);
const verify = (u, productId, purchaseToken) => api('POST', '/api/packages/play/verify', { token: u.token, play: true, body: { productId, purchaseToken } });

test('top up Google Play: koin masuk sekali, token palsu / akun lain / dibatalkan ditolak', async () => {
  await A('PATCH', '/api/admin/settings', { first_topup_bonus_percent: 0 });
  const u = await register('pembeliplay');
  const other = await register('akunlainplay');
  const pk = (await api('GET', '/api/packages', { token: u.token, play: true })).body;
  assert.equal(typeof pk.playBilling, 'boolean');
  const p = pk.packages[0];
  assert.equal(p.productId, `coins_${p.coins}`);

  const before0 = await coinsOf(u.id);
  fake.set(`${p.productId}|tok-1`, { purchaseState: 0, orderId: 'GPA.1111-2222', obfuscatedExternalAccountId: String(u.id), purchaseType: 0 });
  const r = await verify(u, p.productId, 'tok-1');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.credited, true);
  assert.equal(await coinsOf(u.id), before0 + p.coins);
  assert.deepEqual(consumed, ['tok-1']);
  const o = (await db.query(`SELECT provider, status, payment_type FROM topup_orders WHERE order_id = 'GPA.1111-2222'`)).rows[0];
  assert.deepEqual(o, { provider: 'play', status: 'paid', payment_type: 'google_play_test' });

  // kirim ulang token yang sama: tidak menambah koin lagi
  const again = await verify(u, p.productId, 'tok-1');
  assert.equal(again.status, 200);
  assert.equal(again.body.credited, false);
  assert.equal(await coinsOf(u.id), before0 + p.coins);
  // token yang sama dari akun lain
  assert.equal((await verify(other, p.productId, 'tok-1')).status, 409);

  // token tidak dikenal Google
  assert.equal((await verify(u, p.productId, 'palsu')).status, 400);
  // pembelian milik akun lain (obfuscated account id beda)
  fake.set(`${p.productId}|tok-2`, { purchaseState: 0, orderId: 'GPA.2', obfuscatedExternalAccountId: String(other.id) });
  assert.equal((await verify(u, p.productId, 'tok-2')).status, 403);
  // dibatalkan
  fake.set(`${p.productId}|tok-3`, { purchaseState: 1, orderId: 'GPA.3' });
  assert.equal((await verify(u, p.productId, 'tok-3')).status, 400);
  // tertunda: belum menambah koin
  fake.set(`${p.productId}|tok-4`, { purchaseState: 2, orderId: 'GPA.4' });
  const pend = await verify(u, p.productId, 'tok-4');
  assert.equal(pend.body.pending, true);
  // produk tidak valid
  assert.equal((await verify(u, 'lucky_box', 'tok-1')).status, 400);
  assert.equal(await coinsOf(u.id), before0 + p.coins);
  // pembelian tercatat sebagai top up (level/VIP)
  const t = (await db.query(`SELECT topup_total FROM users WHERE id = $1`, [u.id])).rows[0];
  assert.equal(Number(t.topup_total), p.coins);
});
