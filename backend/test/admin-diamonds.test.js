/**
 * Transfer diamond oleh admin: tambah/kurangi diamond host, catatan wajib, hanya host, batas per transaksi, tercatat.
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
  host = await register('hostdia');
  await db.query(`UPDATE users SET role = 'host', host_status = 'approved', diamonds = 1000 WHERE id = $1`, [host.id]);
  user = await register('biasa');
});

after(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await db.pool.end();
});

const give = (id, amount, note = 'Kompensasi gangguan') => api('POST', `/api/admin/users/${id}/diamonds`, { token: admin.token, body: { amount, note } });

test('admin menambah dan mengurangi diamond host; tercatat dengan catatan dan nama admin', async () => {
  assert.equal((await api('POST', `/api/admin/users/${host.id}/diamonds`, { token: host.token, body: { amount: 5, note: 'coba sendiri' } })).status, 403, 'bukan admin ditolak');
  const add = await give(host.id, 5000);
  assert.equal(add.status, 200, JSON.stringify(add.body));
  assert.equal(add.body.diamonds, 6000);
  assert.equal(await diamonds(host.id), 6000);
  const sub = await give(host.id, -2500, 'Koreksi salah kirim');
  assert.equal(sub.body.diamonds, 3500);

  const led = (await db.query(`SELECT reason, amount, balance_after, note FROM ledger WHERE user_id = $1 AND currency = 'diamond' ORDER BY id`, [host.id])).rows;
  assert.deepEqual(led.map((r) => [r.reason, Number(r.amount), Number(r.balance_after)]), [['admin_diamond', 5000, 6000], ['admin_diamond_adjust', -2500, 3500]]);
  assert.equal(led[1].note, 'Koreksi salah kirim');

  const log = (await api('GET', `/api/admin/diamond-log?userId=${host.id}`, { token: admin.token })).body;
  assert.equal(log.length, 2);
  assert.equal(log[0].amount, -2500);
  assert.equal(log[0].admin, 'admin');
  const notes = (await api('GET', '/api/notifications', { token: host.token })).body;
  assert.ok(notes.some((n) => /Diamond ditambahkan/.test(n.title)));
});

test('aturan: catatan wajib, hanya host, jumlah bukan 0, ada batas, tidak boleh jadi minus', async () => {
  assert.equal((await api('POST', `/api/admin/users/${host.id}/diamonds`, { token: admin.token, body: { amount: 10 } })).status, 400, 'tanpa catatan');
  assert.equal((await give(host.id, 10, 'ab')).status, 400, 'catatan terlalu pendek');
  assert.equal((await give(host.id, 0)).status, 400);
  assert.equal((await give(host.id, 1000001)).status, 400, 'melebihi batas');
  assert.equal((await give(user.id, 100)).status, 400, 'pengguna biasa bukan host');
  assert.equal((await give(99999999, 100)).status, 404);
  const before = await diamonds(host.id);
  const over = await give(host.id, -(before + 1));
  assert.equal(over.status, 400);
  assert.match(over.body.error.message, /tidak cukup/);
  assert.equal(await diamonds(host.id), before, 'saldo tidak berubah');
});
