/**
 * Riwayat transaksi di panel admin: koin pengguna (top up, gift, game, chat) dan penghasilan diamond host.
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

let server, base, admin, host, user;

async function api(method, p, { token, body } = {}) {
  const res = await fetch(base + p, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
async function register(username) {
  const r = await api('POST', '/api/auth/register', { body: { username, password: 'rahasia123', displayName: username } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { id: Number(r.body.user.id), token: r.body.accessToken };
}
const wallet = require('../src/services/wallet');
const diamonds = async (id) => Number((await db.query(`SELECT diamonds FROM users WHERE id = $1`, [id])).rows[0].diamonds);

before(async () => {
  await db.query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
  await migrate();
  const hash = await bcrypt.hash('admin123', 4);
  await db.query(`INSERT INTO users (username, password_hash, display_name, role) VALUES ('admin', $1, 'Admin', 'admin')`, [hash]);
  server = http.createServer(createApp());
  realtime.attach(server);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = { token: (await api('POST', '/api/auth/login', { body: { login: 'admin', password: 'admin123' } })).body.accessToken };
  host = await register('hostriwayat');
  await db.query(`UPDATE users SET role = 'host', host_status = 'approved', profile_completed = true, gender = 'female', verified = true WHERE id = $1`, [host.id]);
  host.token = (await api('POST', '/api/auth/login', { body: { login: 'hostriwayat', password: 'rahasia123' } })).body.accessToken;
  user = await register('pembeli');
});

after(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await db.pool.end();
});

test('riwayat koin pengguna: top up, gift chat & live (nama gift dan host), game taruhan & menang, ringkasan per kelompok', async () => {
  assert.equal((await api('POST', `/api/admin/users/${user.id}/coins`, { token: admin.token, body: { amount: 50000, note: 'Transfer BCA' } })).status, 200);
  const gift = (await db.query(`INSERT INTO gifts (name, price, icon) VALUES ('Mawar Riwayat', 100, '🌹') RETURNING id, name, price`)).rows[0];
  const conv = (await api('POST', '/api/conversations', { token: user.token, body: { hostId: host.id } })).body;
  assert.equal((await api('POST', `/api/conversations/${conv.id}/gifts`, { token: user.token, body: { giftId: gift.id, count: 1 } })).status, 201);
  const live = await api('POST', '/api/live/start', { token: host.token, body: {} });
  assert.equal(live.status, 201, JSON.stringify(live.body));
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [live.body.id]);
  assert.equal((await api('POST', `/api/live/${live.body.id}/gift`, { token: user.token, body: { giftId: gift.id, count: 1 } })).status, 201);
  await db.tx(async (c) => {
    await wallet.debitCoins(c, user.id, 1000, 'slots_bet', { type: 'slots' });
    await wallet.creditCoins(c, user.id, 2500, 'slots_win', { type: 'slots' });
    await wallet.debitCoins(c, user.id, 300, 'park_bet', { type: 'park' });
  });

  const r = await api('GET', `/api/admin/users/${user.id}/history?currency=coin&days=30`, { token: admin.token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.user.username, 'pembeli');
  const s = r.body.summary;
  assert.equal(s.topup.in, 50000);
  assert.equal(s.gift.out, -2 * Number(gift.price));
  assert.equal(s.gift.count, 2);
  assert.deepEqual(s.game, { in: 2500, out: -1300, count: 3 });
  const items = r.body.items;
  assert.equal(items[0].label, 'Taruhan Greedy Park');
  assert.equal(items[0].place, 'game');
  const sends = items.filter((x) => x.reason === 'gift_send');
  assert.equal(sends.length, 2);
  for (const x of sends) {
    assert.equal(x.giftName, gift.name);
    assert.equal(x.peer.id, host.id);
  }
  assert.deepEqual(sends.map((x) => x.place).sort(), ['chat', 'live']);
  const top = items.find((x) => x.group === 'topup');
  assert.equal(top.label, 'Top up oleh admin');
  assert.equal(top.note, 'Transfer BCA');

  // filter kelompok game saja
  const g = (await api('GET', `/api/admin/users/${user.id}/history?currency=coin&group=game`, { token: admin.token })).body;
  assert.equal(g.items.length, 3);
  assert.ok(g.items.every((x) => x.group === 'game'));
  // halaman berikutnya
  const next = (await api('GET', `/api/admin/users/${user.id}/history?currency=coin&before=${items[1].id}`, { token: admin.token })).body;
  assert.ok(next.items.every((x) => x.id < items[1].id));
  assert.equal((await api('GET', `/api/admin/users/${user.id}/history?group=xx`, { token: admin.token })).status, 400);
});

test('riwayat penghasilan host (diamond): gift chat & live dengan nama pengirim; hanya Owner', async () => {
  const r = await api('GET', `/api/admin/users/${host.id}/history?currency=diamond`, { token: admin.token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const inc = r.body.items.filter((x) => x.reason === 'gift_income');
  assert.equal(inc.length, 2);
  for (const x of inc) {
    assert.equal(x.peer.id, user.id, 'pengirim gift terlihat');
    assert.ok(x.giftName);
    assert.ok(x.amount > 0);
  }
  assert.equal(r.body.summary.gift.in, inc.reduce((a, x) => a + x.amount, 0));
  assert.equal(r.body.summary.gift.in, await diamonds(host.id));
  // pengguna biasa tidak bisa membuka
  assert.equal((await api('GET', `/api/admin/users/${host.id}/history`, { token: user.token })).status, 403);
  assert.equal((await api('GET', `/api/admin/users/999999/history`, { token: admin.token })).status, 404);
});
