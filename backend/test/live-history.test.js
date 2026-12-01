/**
 * Riwayat siaran host.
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
  await db.query(`UPDATE users SET verified = true WHERE id = $1`, [h.id]);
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

const login = async (u) => (await api('POST', '/api/auth/login', { body: { login: u, password: 'rahasia123' } })).body.accessToken;
const mkStream = async (hostId, { startMinAgo, minutes, peak, diamonds, title, reason = 'host' }) =>
  Number((await db.query(
    `INSERT INTO live_streams (host_id, title, public_id, secret_hash, status, started_at, ended_at, ended_reason, peak_viewers, gift_diamonds)
     VALUES ($1, $2, $3, 'x', 'ended', now() - ($4 || ' minutes')::interval, now() - ($4 || ' minutes')::interval + ($5 || ' minutes')::interval, $6, $7, $8) RETURNING id`,
    [hostId, title, 'p' + Math.random().toString(16).slice(2, 10), String(startMinAgo), String(minutes), reason, peak, diamonds]
  )).rows[0].id);

test('riwayat siaran host: daftar terbaru dulu, total 7 dan 30 hari, rincian dengan pengirim gift terbesar', async () => {
  const host = await makeHost('hosthist');
  const other = await makeHost('hostother');
  const tok = await login('hosthist');
  const f1 = await register('histfan1');
  const f2 = await register('histfan2');
  const a = await mkStream(host.id, { startMinAgo: 3 * 24 * 60, minutes: 60, peak: 12, diamonds: 700, title: 'Siaran lama' });
  const b = await mkStream(host.id, { startMinAgo: 180, minutes: 90, peak: 30, diamonds: 1500, title: 'Siaran baru', reason: 'limit' });
  await mkStream(host.id, { startMinAgo: 40 * 24 * 60, minutes: 30, peak: 5, diamonds: 100, title: 'Lebih dari 30 hari' });
  const o = await mkStream(other.id, { startMinAgo: 60, minutes: 30, peak: 9, diamonds: 50, title: 'Host lain' });
  for (const f of [f1, f2]) await db.query(`INSERT INTO live_viewers (stream_id, user_id) VALUES ($1, $2)`, [b, f.id]);
  await db.query(`INSERT INTO live_gift_log (stream_id, user_id, coins, host_diamonds) VALUES ($1, $2, 1000, 100), ($1, $2, 500, 50), ($1, $3, 300, 30)`, [b, f1.id, f2.id]);
  await db.query(`INSERT INTO follows (follower_id, followee_id, created_at) VALUES ($1, $2, now() - interval '170 minutes')`, [f1.id, host.id]);

  const h = await api('GET', '/api/live/history', { token: tok });
  assert.equal(h.status, 200, JSON.stringify(h.body));
  assert.deepEqual(h.body.items.map((x) => x.title), ['Siaran baru', 'Siaran lama', 'Lebih dari 30 hari']);
  const nb = h.body.items[0];
  assert.equal(nb.durationSeconds, 90 * 60);
  assert.equal(nb.viewers, 2);
  assert.equal(nb.gifters, 2);
  assert.equal(nb.peakViewers, 30);
  assert.equal(nb.giftDiamonds, 1500);
  assert.equal(nb.newFollowers, 1);
  assert.equal(nb.endedReason, 'limit');
  // total: 7 hari = 2 siaran; 30 hari = 2 siaran (yang 40 hari lalu tidak ikut)
  assert.equal(h.body.totals.week.count, 2);
  assert.equal(h.body.totals.week.seconds, (60 + 90) * 60);
  assert.equal(h.body.totals.week.giftDiamonds, 2200);
  assert.equal(h.body.totals.week.peakViewers, 30);
  assert.equal(h.body.totals.month.count, 2);

  const d = await api('GET', `/api/live/history/${b}`, { token: tok });
  assert.equal(d.status, 200, JSON.stringify(d.body));
  assert.equal(d.body.topGifters.length, 2);
  assert.equal(d.body.topGifters[0].user.displayName, 'histfan1');
  assert.equal(d.body.topGifters[0].diamonds, 150);
  assert.equal(d.body.topGifters[1].diamonds, 30);

  // siaran host lain tidak bisa dilihat; pengguna biasa ditolak
  assert.equal((await api('GET', `/api/live/history/${o}`, { token: tok })).status, 404);
  assert.equal((await api('GET', '/api/live/history', { token: f1.token })).status, 403);
  // host tanpa siaran: daftar kosong
  const empty = await api('GET', '/api/live/history', { token: await login('hostother') });
  assert.equal(empty.body.items.length, 1);
});
