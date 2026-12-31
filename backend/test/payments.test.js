/**
 * Top up lewat Midtrans (Snap + webhook bertanda tangan).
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
const KEY = 'SB-Mid-server-testkey';
const sign = (orderId, code, gross) => crypto.createHash('sha512').update(`${orderId}${code}${gross}${KEY}`).digest('hex');
const hook = (n) => api('POST', '/api/payments/midtrans', { body: n });
const coinsOf = async (u) => Number((await db.query(`SELECT coins FROM users WHERE id = $1`, [u.id])).rows[0].coins);

// Palsukan panggilan ke Midtrans Snap
const realFetch = global.fetch;
let snapCalls = [];
function stubSnap() {
  global.fetch = async (url, opts) => {
    if (String(url).includes('app.sandbox.midtrans.com/snap/v1/transactions')) {
      snapCalls.push({ url: String(url), auth: opts.headers.authorization, body: JSON.parse(opts.body) });
      return { ok: true, status: 201, json: async () => ({ token: 'snap-token-1', redirect_url: 'https://app.sandbox.midtrans.com/snap/v4/redirection/snap-token-1' }) };
    }
    return realFetch(url, opts);
  };
}

test('buat pesanan Midtrans, bayar lewat webhook: koin + bonus pertama masuk sekali', async () => {
  stubSnap();
  const u = await register('penggunamidtrans');
  // bawaan: Midtrans mati (menunggu akun disetujui) -> app memakai WhatsApp, pesanan ditolak
  assert.equal((await api('GET', '/api/packages', { token: u.token })).body.pay, false);
  const off = await api('POST', `/api/packages/${(await api('GET', '/api/packages', { token: u.token })).body.packages[0].id}/order`, { token: u.token });
  assert.equal(off.status, 400);
  assert.equal(off.body.error.code, 'PAYMENT_DISABLED');
  assert.equal((await api('PATCH', '/api/admin/settings', { token: admin, body: { topup_midtrans: 1 } })).status, 200);
  const pk = (await api('GET', '/api/packages', { token: u.token })).body;
  assert.equal(pk.pay, true);
  const p = pk.packages[0];

  assert.equal((await api('POST', `/api/packages/${p.id}/order`)).status, 401);
  const r = await api('POST', `/api/packages/${p.id}/order`, { token: u.token });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.match(r.body.redirectUrl, /midtrans\.com/);
  assert.equal(r.body.amount, p.priceIdr);
  assert.equal(snapCalls[0].body.transaction_details.gross_amount, p.priceIdr);
  assert.equal(snapCalls[0].auth, 'Basic ' + Buffer.from(KEY + ':').toString('base64'));
  const orderId = r.body.orderId;
  assert.equal((await api('GET', `/api/packages/orders/${orderId}`, { token: u.token })).body.status, 'pending');
  assert.equal((await api('GET', `/api/packages/orders/${orderId}`, { token: (await register('orangasing')).token })).status, 404);

  const gross = `${p.priceIdr}.00`;
  // tanda tangan salah ditolak
  assert.equal((await hook({ order_id: orderId, status_code: '200', gross_amount: gross, signature_key: 'x', transaction_status: 'settlement' })).status, 401);
  assert.equal(await coinsOf(u), 0);
  // jumlah tidak cocok ditolak
  assert.equal((await hook({ order_id: orderId, status_code: '200', gross_amount: '1.00', signature_key: sign(orderId, '200', '1.00'), transaction_status: 'settlement' })).status, 400);

  const ok = { order_id: orderId, status_code: '200', gross_amount: gross, signature_key: sign(orderId, '200', gross), transaction_status: 'settlement', payment_type: 'qris' };
  assert.equal((await hook(ok)).status, 200);
  const bonus = Math.min(20000, Math.floor((p.coins * 20) / 100));
  assert.equal(await coinsOf(u), p.coins + bonus);
  const st = (await api('GET', `/api/packages/orders/${orderId}`, { token: u.token })).body;
  assert.equal(st.status, 'paid');
  assert.equal(st.bonusCoins, bonus);

  // notifikasi ganda tidak menambah koin lagi
  assert.equal((await hook(ok)).status, 200);
  assert.equal(await coinsOf(u), p.coins + bonus);
  // level/VIP ikut naik dari total top up
  const me = (await api('GET', '/api/me', { token: u.token })).body;
  assert.ok(me.coins === p.coins + bonus);
});

test('pilihan metode: QRIS membatasi pembayaran Snap, metode asing ditolak', async () => {
  const u = await register('penggunametode');
  const p = (await api('GET', '/api/packages', { token: u.token })).body.packages[0];
  const r = await api('POST', `/api/packages/${p.id}/order`, { token: u.token, body: { method: 'qris' } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(snapCalls[snapCalls.length - 1].body.enabled_payments, ['other_qris']);
  const all = await api('POST', `/api/packages/${p.id}/order`, { token: u.token });
  assert.equal(snapCalls[snapCalls.length - 1].body.enabled_payments, undefined);
  assert.equal(all.status, 201);
  assert.equal((await api('POST', `/api/packages/${p.id}/order`, { token: u.token, body: { method: 'bitcoin' } })).status, 400);
});

test('promo 3 hari: bayar sekali, koin diklaim per hari, satu kali beli per pengguna', async () => {
  const u = await register('penggunapromo');
  const info = (await api('GET', '/api/packages', { token: u.token })).body;
  const pr = info.promo;
  assert.equal(pr.priceIdr, 180000);
  assert.deepEqual(pr.days, [90000, 38000, 52000]);
  assert.equal(pr.purchased, false);

  const r = await api('POST', `/api/packages/promo/${pr.id}/order`, { token: u.token, body: { method: 'qris' } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.amount, 180000);
  assert.equal(r.body.coins, 180000);
  const orderId = r.body.orderId;
  assert.equal((await api('POST', `/api/packages/promo/claim/1`, { token: u.token })).status, 404); // belum bayar

  const gross = '180000.00';
  assert.equal((await hook({ order_id: orderId, status_code: '200', gross_amount: gross, signature_key: sign(orderId, '200', gross), transaction_status: 'settlement' })).status, 200);
  assert.equal(await coinsOf(u), 90000); // koin hari 1 langsung masuk saat bayar
  assert.equal((await api('GET', `/api/packages/orders/${orderId}`, { token: u.token })).body.promo, true);
  // tidak bisa beli dua kali
  assert.equal((await api('POST', `/api/packages/promo/${pr.id}/order`, { token: u.token })).status, 400);

  let st = (await api('GET', '/api/packages', { token: u.token })).body.promo;
  assert.deepEqual(st.status, ['claimed', 'locked', 'locked']);
  assert.equal((await api('POST', '/api/packages/promo/claim/2', { token: u.token })).status, 400);
  assert.equal((await api('POST', '/api/packages/promo/claim/1', { token: u.token })).status, 409); // sudah masuk otomatis
  assert.equal(await coinsOf(u), 90000);
  // notifikasi ganda dari Midtrans tidak menambah koin lagi
  assert.equal((await hook({ order_id: orderId, status_code: '200', gross_amount: gross, signature_key: sign(orderId, '200', gross), transaction_status: 'settlement' })).status, 200);
  assert.equal(await coinsOf(u), 90000);

  // Maju satu hari: hari ke-2 terbuka
  await db.query(`UPDATE promo_purchases SET start_date = start_date - 1 WHERE user_id = $1`, [u.id]);
  assert.equal((await api('POST', '/api/packages/promo/claim/2', { token: u.token })).status, 200);
  assert.equal((await api('POST', '/api/packages/promo/claim/3', { token: u.token })).status, 400);
  await db.query(`UPDATE promo_purchases SET start_date = start_date - 1 WHERE user_id = $1`, [u.id]);
  assert.equal((await api('POST', '/api/packages/promo/claim/3', { token: u.token })).status, 200);
  assert.equal(await coinsOf(u), 180000);
  // semua diklaim: banner hilang
  assert.equal((await api('GET', '/api/packages', { token: u.token })).body.promo, null);

  // Admin: ubah & nonaktifkan
  const list = (await A('GET', '/api/admin/topup-promos')).body;
  assert.equal(list.length, 1);
  assert.equal((await A('PATCH', `/api/admin/topup-promos/${pr.id}`, { active: false })).status, 200);
  const other = await register('penggunapromo2');
  assert.equal((await api('GET', '/api/packages', { token: other.token })).body.promo, null);
  assert.equal((await A('PATCH', `/api/admin/topup-promos/${pr.id}`, { active: true, priceIdr: 150000, days: [50000, 50000, 50000] })).status, 200);
  assert.equal((await api('GET', '/api/packages', { token: other.token })).body.promo.priceIdr, 150000);
});

test('tanda tangan memakai Signature Secret Key diterima bila MIDTRANS_SIGNATURE_KEY diisi (Server Key tetap diterima)', async () => {
  const config = require('../src/config');
  config.midtransSignatureKey = 'sig-secret-test';
  try {
    const u = await register('penggunasignature');
    const p = (await api('GET', '/api/packages', { token: u.token })).body.packages[0];
    const orderId = (await api('POST', `/api/packages/${p.id}/order`, { token: u.token })).body.orderId;
    const gross = `${p.priceIdr}.00`;
    const sig = crypto.createHash('sha512').update(`${orderId}200${gross}sig-secret-test`).digest('hex');
    assert.equal((await hook({ order_id: orderId, status_code: '200', gross_amount: gross, signature_key: 'salah', transaction_status: 'settlement' })).status, 401);
    assert.equal((await hook({ order_id: orderId, status_code: '200', gross_amount: gross, signature_key: sig, transaction_status: 'settlement' })).status, 200);
    assert.ok((await coinsOf(u)) >= p.coins);
  } finally {
    config.midtransSignatureKey = '';
  }
});

test('pesanan kedaluwarsa tidak menambah koin; pesanan tak dikenal diabaikan', async () => {
  const u = await register('penggunaexpire');
  const p = (await api('GET', '/api/packages', { token: u.token })).body.packages[0];
  const orderId = (await api('POST', `/api/packages/${p.id}/order`, { token: u.token })).body.orderId;
  const gross = `${p.priceIdr}.00`;
  assert.equal((await hook({ order_id: orderId, status_code: '407', gross_amount: gross, signature_key: sign(orderId, '407', gross), transaction_status: 'expire' })).status, 200);
  assert.equal((await api('GET', `/api/packages/orders/${orderId}`, { token: u.token })).body.status, 'expired');
  assert.equal(await coinsOf(u), 0);
  assert.equal((await hook({ order_id: 'AMR-0-0', status_code: '200', gross_amount: '1.00', signature_key: sign('AMR-0-0', '200', '1.00'), transaction_status: 'settlement' })).status, 200);
});

after(() => { global.fetch = realFetch; });

test('promo yang sama terbayar dua kali: pembayaran kedua tidak hilang (seluruh koin paket langsung masuk)', async () => {
  await db.query(`UPDATE topup_promos SET active = true`);
  const u = await register('promoganda');
  const pr = (await api('GET', '/api/packages', { token: u.token })).body.promo;
  // dua pesanan dibuat sebelum salah satunya lunas
  const a = (await api('POST', `/api/packages/promo/${pr.id}/order`, { token: u.token, body: { method: 'qris' } })).body.orderId;
  const b = (await api('POST', `/api/packages/promo/${pr.id}/order`, { token: u.token, body: { method: 'qris' } })).body.orderId;
  const gross = pr.priceIdr.toFixed(2);
  for (const id of [a, b]) {
    const hr = await hook({ order_id: id, status_code: '200', gross_amount: gross, signature_key: sign(id, '200', gross), transaction_status: 'settlement' });
    assert.equal(hr.status, 200, JSON.stringify(hr.body));
  }
  // pesanan pertama: koin hari 1; pesanan kedua: seluruh paket
  assert.equal(await coinsOf(u), pr.days[0] + pr.days.reduce((x, y) => x + y, 0));
  assert.equal((await db.query(`SELECT COUNT(*)::int AS n FROM promo_purchases WHERE user_id = $1`, [u.id])).rows[0].n, 1);
});
