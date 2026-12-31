/**
 * Top up lewat DOKU Checkout (pesanan + webhook bertanda tangan HMAC).
 * PERINGATAN: database di DATABASE_URL akan DIKOSONGKAN.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const bcrypt = require('bcryptjs');

process.env.NODE_ENV = 'test';
process.env.MIDTRANS_SERVER_KEY = 'SB-Mid-server-testkey';
process.env.DOKU_CLIENT_ID = 'BRN-test-client';
process.env.DOKU_SECRET_KEY = 'SK-doku-test-secret';
process.env.DOKU_SANDBOX = 'true';
process.env.DOKU_NOTIFY_URL = 'https://api.contoh.test/api/payments/doku';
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


const crypto = require('crypto');
const coinsOf = async (u) => Number((await db.query(`SELECT coins FROM users WHERE id = $1`, [u.id])).rows[0].coins);
const SECRET = 'SK-doku-test-secret';
function sig(headers, target, raw) {
  const digest = crypto.createHash('sha256').update(raw).digest('base64');
  const comp = `Client-Id:${headers['Client-Id']}\nRequest-Id:${headers['Request-Id']}\nRequest-Timestamp:${headers['Request-Timestamp']}\nRequest-Target:${target}\nDigest:${digest}`;
  return 'HMACSHA256=' + crypto.createHmac('sha256', SECRET).update(comp).digest('base64');
}
async function hook(n, { badSig = false } = {}) {
  const raw = JSON.stringify(n);
  const h = { 'Client-Id': 'BRN-test-client', 'Request-Id': crypto.randomUUID(), 'Request-Timestamp': new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') };
  h.Signature = badSig ? 'HMACSHA256=xxxx' : sig(h, '/api/payments/doku', raw);
  const res = await fetch(base + '/api/payments/doku', { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: raw });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const realFetch = global.fetch;
let calls = [];
let rejectTypes = false;
function stubDoku() {
  global.fetch = async (url, opts) => {
    if (String(url) === 'https://api-sandbox.doku.com/checkout/v1/payment') {
      const body = JSON.parse(opts.body);
      calls.push({ headers: opts.headers, body, sigOk: opts.headers.Signature === sig(opts.headers, '/checkout/v1/payment', opts.body) });
      if (rejectTypes && body.payment.payment_method_types) return { ok: false, status: 400, json: async () => ({ error: { message: 'payment method not active' } }) };
      return { ok: true, status: 200, json: async () => ({ message: ['SUCCESS'], response: { payment: { url: 'https://sandbox.doku.com/checkout-link-v2/abc', token_id: 'tok-1' } } }) };
    }
    return realFetch(url, opts);
  };
}

test('DOKU: pesanan bertanda tangan, webhook sah menambah koin sekali; tanda tangan palsu ditolak', async () => {
  stubDoku();
  calls = [];
  const u = await register('penggunadoku');
  // kunci DOKU terpasang tapi belum dipilih admin -> mati
  assert.equal((await api('GET', '/api/packages', { token: u.token })).body.pay, false);
  const st = await A('GET', '/api/admin/settings');
  assert.deepEqual(st.body._gateways, { midtrans: true, doku: true, dokuSandbox: true });
  assert.equal((await A('PATCH', '/api/admin/settings', { topup_gateway: 2 })).status, 200);
  const pk = (await api('GET', '/api/packages', { token: u.token })).body;
  assert.equal(pk.pay, true);
  const p = pk.packages[0];

  const r = await api('POST', `/api/packages/${p.id}/order`, { token: u.token, body: { method: 'qris' } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.redirectUrl, 'https://sandbox.doku.com/checkout-link-v2/abc');
  assert.equal(calls.length, 1);
  assert.ok(calls[0].sigOk);
  assert.equal(calls[0].body.order.invoice_number, r.body.orderId);
  assert.equal(calls[0].body.order.amount, p.priceIdr);
  assert.deepEqual(calls[0].body.payment.payment_method_types, ['QRIS']);
  assert.equal(calls[0].body.additional_info.override_notification_url, 'https://api.contoh.test/api/payments/doku');

  const before = await coinsOf(u);
  const n = { order: { invoice_number: r.body.orderId, amount: p.priceIdr }, transaction: { status: 'SUCCESS' }, channel: { id: 'QRIS' } };
  assert.equal((await hook(n, { badSig: true })).status, 401);
  assert.equal((await hook({ ...n, order: { ...n.order, amount: p.priceIdr - 1 } })).status, 400);
  assert.equal(await coinsOf(u), before);
  assert.equal((await hook(n)).status, 200);
  const after1 = await coinsOf(u);
  assert.ok(after1 >= before + p.coins);
  assert.equal((await hook(n)).status, 200); // notifikasi ulang tidak menambah lagi
  assert.equal(await coinsOf(u), after1);
  const o = (await api('GET', `/api/packages/orders/${r.body.orderId}`, { token: u.token })).body;
  assert.equal(o.status, 'paid');
  const { rows } = await db.query(`SELECT provider, payment_type FROM topup_orders WHERE order_id = $1`, [r.body.orderId]);
  assert.deepEqual(rows[0], { provider: 'doku', payment_type: 'QRIS' });

  // webhook Midtrans tidak bisa melunasi pesanan DOKU
  const u2 = await register('penggunadoku2');
  const r2 = await api('POST', `/api/packages/${p.id}/order`, { token: u2.token });
  const mt = { order_id: r2.body.orderId, status_code: '200', gross_amount: String(p.priceIdr) + '.00', transaction_status: 'settlement' };
  mt.signature_key = crypto.createHash('sha512').update(`${mt.order_id}${mt.status_code}${mt.gross_amount}SB-Mid-server-testkey`).digest('hex');
  assert.equal((await api('POST', '/api/payments/midtrans', { body: mt })).status, 200);
  assert.equal((await api('GET', `/api/packages/orders/${r2.body.orderId}`, { token: u2.token })).body.status, 'pending');
  global.fetch = realFetch;
});

test('DOKU: metode belum aktif di akun -> coba ulang dengan semua metode; FAILED/EXPIRED tidak menambah koin', async () => {
  stubDoku();
  calls = [];
  rejectTypes = true;
  const u = await register('penggunadoku3');
  const p = (await api('GET', '/api/packages', { token: u.token })).body.packages[0];
  const r = await api('POST', `/api/packages/${p.id}/order`, { token: u.token, body: { method: 'shopeepay' } });
  assert.equal(r.status, 201);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.payment.payment_method_types, undefined);
  rejectTypes = false;
  const before = await coinsOf(u);
  assert.equal((await hook({ order: { invoice_number: r.body.orderId, amount: p.priceIdr }, transaction: { status: 'EXPIRED' } })).status, 200);
  assert.equal(await coinsOf(u), before);
  assert.equal((await api('GET', `/api/packages/orders/${r.body.orderId}`, { token: u.token })).body.status, 'expired');
  // admin mematikan -> pesanan baru ditolak
  await A('PATCH', '/api/admin/settings', { topup_gateway: 0 });
  assert.equal((await api('POST', `/api/packages/${p.id}/order`, { token: u.token })).body.error.code, 'PAYMENT_DISABLED');
  global.fetch = realFetch;
});
