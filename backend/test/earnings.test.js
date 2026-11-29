/**
 * Ringkasan pendapatan host.
 * PERINGATAN: database di DATABASE_URL akan DIKOSONGKAN.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const bcrypt = require('bcryptjs');

process.env.NODE_ENV = 'test';
process.env.LIVE_MEDIA_API = ''; // jangan sinkron ke media server sungguhan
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

async function api(method, p, { token, body, headers } = {}) {
  const res = await fetch(base + p, {
    method,
    headers: { 'content-type': 'application/json', ...(headers || {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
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
const add = (uid, reason, amount, daysAgo = 0) =>
  db.query(
    `INSERT INTO ledger (user_id, currency, amount, balance_after, reason, created_at)
     VALUES ($1, 'diamond', $2, 0, $3, now() - ($4 || ' days')::interval)`,
    [uid, amount, reason, String(daysAgo)]
  );

test('pendapatan host: hanya host, total per kelompok dan periode, 7 hari terakhir, durasi live', async () => {
  const user = await register('bukanhost');
  assert.equal((await api('GET', '/api/earnings', { token: user.token })).status, 403);

  const host = await makeHost('hostduit');
  const empty = (await api('GET', '/api/earnings', { token: host.token })).body;
  assert.equal(empty.total, 0);
  assert.equal(empty.daily.length, 7);

  await add(host.id, 'chat_income', 100);
  await add(host.id, 'gift_income', 500);
  await add(host.id, 'media_income', 40);
  await add(host.id, 'task_reward', 10);
  await add(host.id, 'gift_income', 300, 3); // 3 hari lalu
  await add(host.id, 'chat_income', 70, 60); // dua bulan lalu: hanya masuk total
  await add(host.id, 'gift_send', 999); // bukan pendapatan
  await db.query(`UPDATE users SET diamonds = 1020 WHERE id = $1`, [host.id]);
  await db.query(
    `INSERT INTO live_streams (host_id, status, title, public_id, secret_hash, started_at, ended_at)
     VALUES ($1, 'ended', 'x', 'abcdef0123456789', 'h', now() - interval '31 minutes', now() - interval '1 minute')`,
    [host.id]
  );
  const r = (await api('GET', '/api/earnings', { token: host.token })).body;
  assert.equal(r.balance, 1020);
  assert.equal(r.today, 650);
  assert.equal(r.total, 1020);
  assert.equal(r.groups.gift.today, 500);
  assert.equal(r.groups.gift.total, 800);
  assert.equal(r.groups.chat.total, 170);
  assert.equal(r.groups.media.today, 40);
  assert.equal(r.groups.bonus.today, 10);
  assert.ok(r.week >= 650 && r.week <= 950);
  assert.equal(r.daily[6].diamonds, 650);
  assert.equal(r.daily[3].diamonds, 300);
  assert.ok(r.liveSecondsToday >= 1700 && r.liveSecondsToday <= 1900, String(r.liveSecondsToday));
});
