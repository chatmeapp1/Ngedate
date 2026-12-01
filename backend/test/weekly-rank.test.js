/**
 * Hadiah peringkat mingguan.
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

const weeklyRank = require('../src/services/weeklyRank');
const setting = (k, v) => db.query(`INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [k, JSON.stringify(v)]);
const row = async (id) => (await db.query(`SELECT coins, diamonds, checkin_cards, checkin_frame, checkin_frame_until FROM users WHERE id = $1`, [id])).rows[0];

test('hadiah peringkat mingguan: 3 teratas minggu lalu dapat hadiah sesuai peringkat, di bawah skor minimal tidak, sekali saja', async () => {
  const ws = await weeklyRank.lastWeekStart();
  const at = `($1::date::timestamp AT TIME ZONE 'Asia/Jakarta') + interval '1 day'`;
  const hostA = await makeHost('rkhostA');
  const streamId = Number((await db.query(`INSERT INTO live_streams (host_id, public_id, secret_hash, status) VALUES ($1, 'rkp1', 'x', 'ended') RETURNING id`, [hostA.id])).rows[0].id);
  const spenders = [];
  for (const [name, score] of [['rks1', 50000], ['rks2', 30000], ['rks3', 20000], ['rks4', 5000]]) {
    const u = await register(name);
    spenders.push(u);
    await db.query(`INSERT INTO live_gift_log (stream_id, user_id, coins, host_diamonds, created_at) VALUES ($2, $3, $4, 0, ${at})`, [ws, streamId, u.id, score]);
  }
  // transaksi minggu ini tidak dihitung
  await db.query(`INSERT INTO live_gift_log (stream_id, user_id, coins, host_diamonds) VALUES ($1, $2, 900000, 0)`, [streamId, spenders[3].id]);
  const hosts = [hostA, await makeHost('rkhostB'), await makeHost('rkhostC')];
  for (const [h, score] of [[hosts[0], 40000], [hosts[1], 15000], [hosts[2], 5000]]) {
    await db.query(`INSERT INTO ledger (user_id, currency, amount, balance_after, reason, created_at) VALUES ($2, 'diamond', $3, 0, 'gift_income', ${at})`, [ws, h.id, score]);
  }
  const before = await Promise.all([...spenders, ...hosts].map((u) => row(u.id)));

  const r = await A('POST', '/api/admin/rank-rewards/run', {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.weekStart, ws);
  assert.equal(r.body.senders, 3);
  assert.equal(r.body.hosts, 2);

  const after = await Promise.all([...spenders, ...hosts].map((u) => row(u.id)));
  // pengirim: #1 bingkai model 1 selama 7 hari + 5 kartu; #2 3 kartu; #3 1 kartu; #4 (skor 5.000 < minimal) tidak
  assert.equal(after[0].checkin_frame, 1);
  assert.ok(new Date(after[0].checkin_frame_until) - Date.now() > 6.9 * 86400000);
  assert.equal(after[0].checkin_cards - before[0].checkin_cards, 5);
  assert.equal(after[1].checkin_cards - before[1].checkin_cards, 3);
  assert.equal(after[2].checkin_cards - before[2].checkin_cards, 1);
  assert.equal(after[3].checkin_cards, before[3].checkin_cards);
  // host: #1 1.000 diamond, #2 500 diamond, #3 (skor 5.000 < minimal) tidak
  assert.equal(Number(after[4].diamonds) - Number(before[4].diamonds), 1000);
  assert.equal(Number(after[5].diamonds) - Number(before[5].diamonds), 500);
  assert.equal(Number(after[6].diamonds), Number(before[6].diamonds));
  assert.equal((await db.query(`SELECT COUNT(*)::int AS n FROM weekly_rank_rewards WHERE week_start = $1`, [ws])).rows[0].n, 5);
  assert.equal((await db.query(`SELECT COUNT(*)::int AS n FROM notifications WHERE type = 'rank'`)).rows[0].n, 5);
  assert.match((await db.query(`SELECT body FROM notifications WHERE user_id = $1 AND type = 'rank'`, [spenders[0].id])).rows[0].body, /bingkai avatar model 1 \(7 hari\) \+ 5 kartu pesan gratis/);

  // dijalankan lagi: tidak membagikan dua kali
  const again = await A('POST', '/api/admin/rank-rewards/run', {});
  assert.equal(again.body.senders, null);
  assert.equal(again.body.hosts, null);
  assert.equal((await row(spenders[0].id)).checkin_cards, after[0].checkin_cards);

  // info untuk app
  const info = (await api('GET', '/api/rankings/rewards', { token: spenders[0].token })).body;
  assert.equal(info.enabled, true);
  assert.equal(info.prizes.senders[0].text, 'bingkai avatar model 1 (7 hari) + 5 kartu pesan gratis');
  assert.equal(info.prizes.hosts[0].text, '1.000 diamond');
  assert.ok(new Date(info.endsAt) > new Date());
  assert.equal(info.lastWeek.winners.length, 5);
  assert.equal(info.lastWeek.winners.find((w) => w.type === 'senders' && w.rank === 1).user.displayName, 'rks1');
});

test('pengaturan hadiah divalidasi, dan bisa dimatikan', async () => {
  assert.equal((await A('PATCH', '/api/admin/settings', { weekly_rank_senders_1: 'diamonds:5' })).status, 400, 'pengirim tidak boleh diamonds');
  assert.equal((await A('PATCH', '/api/admin/settings', { weekly_rank_hosts_1: 'coins:5' })).status, 400, 'host hanya diamonds');
  assert.equal((await A('PATCH', '/api/admin/settings', { weekly_rank_senders_1: 'frame:9:7' })).status, 400);
  assert.equal((await A('PATCH', '/api/admin/settings', { weekly_rank_senders_1: 'coins:500, cards:2' })).status, 200);
  assert.equal((await A('PATCH', '/api/admin/settings', { weekly_rank_senders_3: '' })).status, 200, 'peringkat tanpa hadiah');
  await setting('weekly_rank_enabled', 0);
  const off = await A('POST', '/api/admin/rank-rewards/run', { weekStart: '2020-01-06' });
  assert.equal(off.body.senders, null);
  await setting('weekly_rank_enabled', 1);
  // minggu tanpa data: tidak ada pemenang tetapi tercatat selesai
  const none = await A('POST', '/api/admin/rank-rewards/run', { weekStart: '2020-01-06' });
  assert.equal(none.body.senders, 0);
  assert.equal(none.body.hosts, 0);
});
