/**
 * Game Teen Patti: kartu, urutan tangan, taruhan, pembayaran, batas pengaman.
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

const { io: ioClient } = require('socket.io-client');
const connect = (token) => new Promise((resolve, reject) => {
  const s = ioClient(base, { auth: { token }, transports: ['websocket'] });
  s.on('connect', () => resolve(s));
  s.on('connect_error', reject);
});
const setSetting = (k, v) => db.query(`INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [k, JSON.stringify(v)]);
const login = async (u) => (await api('POST', '/api/auth/login', { body: { login: u, password: 'rahasia123' } })).body.accessToken;

const patti = require('../src/services/patti');
const asMain = async (name, level5 = true, coins = 1000000) => {
  const u = await register(name);
  await db.query(`UPDATE users SET coins = $2, topup_total = $3 WHERE id = $1`, [u.id, coins, level5 ? 300000 : 0]);
  return u;
};
const coinsOf = async (id) => Number((await db.query(`SELECT coins FROM users WHERE id = $1`, [id])).rows[0].coins);
const closeBetting = () => db.query(`UPDATE patti_rounds SET bet_until = now() - interval '1 second', ends_at = now() + interval '8 seconds' WHERE ends_at > now()`);
const card = (rank, suit) => rank - 2 + suit * 13;
const H = (...cs) => patti.evalHand(cs.map(([r, s]) => card(r, s)));

test('Patti: urutan tangan (trail > pure sequence > sequence > color > pair > high)', () => {
  const trail = H([9, 0], [9, 1], [9, 2]);
  const pure = H([10, 3], [11, 3], [12, 3]);
  const seq = H([10, 0], [11, 1], [12, 2]);
  const color = H([2, 1], [9, 1], [13, 1]);
  const pair = H([5, 0], [5, 1], [14, 2]);
  const high = H([14, 0], [9, 1], [4, 2]);
  const order = [trail, pure, seq, color, pair, high];
  for (let i = 0; i < order.length - 1; i++) assert.ok(patti.compare(order[i], order[i + 1]) > 0, `peringkat ${i}`);
  assert.deepEqual([trail[0], pure[0], seq[0], color[0], pair[0], high[0]], [5, 4, 3, 2, 1, 0]);
  // A-2-3 urutan tertinggi, lalu A-K-Q, dan K-Q-J lebih kecil
  const a23 = H([14, 0], [2, 1], [3, 2]);
  const akq = H([14, 0], [13, 1], [12, 2]);
  const kqj = H([13, 0], [12, 1], [11, 2]);
  assert.ok(patti.compare(a23, akq) > 0 && patti.compare(akq, kqj) > 0);
  // trail As terbesar; pasangan yang lebih tinggi menang, lalu kicker
  assert.ok(patti.compare(H([14, 0], [14, 1], [14, 2]), H([13, 0], [13, 1], [13, 2])) > 0);
  assert.ok(patti.compare(H([8, 0], [8, 1], [2, 2]), H([7, 0], [7, 1], [14, 2])) > 0);
  assert.ok(patti.compare(H([8, 0], [8, 1], [9, 2]), H([8, 2], [8, 3], [3, 2])) > 0);
});

test('Patti: bagi kartu 9 kartu berbeda, 3 tangan menang seimbang', () => {
  const cnt = [0, 0, 0];
  for (let i = 0; i < 6000; i++) {
    const d = patti.deal();
    const all = d.hands.flat();
    assert.equal(new Set(all).size, 9);
    assert.ok(all.every((c) => c >= 0 && c < 52));
    cnt[d.result]++;
    // pemenang tidak kalah dari tangan lain
    d.vals.forEach((v, k) => assert.ok(k === d.result || patti.compare(d.vals[d.result], v) >= 0));
  }
  cnt.forEach((c) => assert.ok(c > 1700 && c < 2300, `seimbang ${c}`));
  assert.ok(Math.abs(patti.PAYOUT / 3 - 0.9667) < 0.001);
});

test('Patti: level di bawah 5 dan host ditolak', async () => {
  const low = await asMain('plow', false);
  assert.equal((await api('GET', '/api/patti/state', { token: low.token })).body.error.code, 'LEVEL_TOO_LOW');
  assert.equal((await api('POST', '/api/patti/bet', { token: low.token, body: { slot: 0, amount: 500 } })).status, 403);
  const host = await makeHost('patthost');
  assert.equal((await api('GET', '/api/patti/state', { token: host.token })).status, 403);
  await setSetting('patti_enabled', 0);
  const ok = await asMain('poff');
  assert.equal((await api('GET', '/api/patti/state', { token: ok.token })).body.error.code, 'PATTI_OFF');
  await setSetting('patti_enabled', 1);
});

test('Patti: taruhan memotong koin, validasi, batas per ronde', async () => {
  const u = await asMain('pbettor');
  const s = (await api('GET', '/api/patti/state', { token: u.token })).body;
  assert.equal(s.round.phase, 'bet');
  assert.equal(s.round.hands, null);
  assert.equal(s.slots.length, 3);
  assert.deepEqual(s.chips, [500, 1000, 10000, 30000, 50000]);
  assert.equal((await api('POST', '/api/patti/bet', { token: u.token, body: { slot: 3, amount: 500 } })).status, 400);
  assert.equal((await api('POST', '/api/patti/bet', { token: u.token, body: { slot: 1, amount: 5000 } })).status, 400);
  assert.equal((await api('POST', '/api/patti/bet', { token: u.token, body: { slot: 1, amount: 10000 } })).status, 201);
  assert.equal(await coinsOf(u.id), 990000);
  assert.deepEqual((await api('GET', '/api/patti/state', { token: u.token })).body.mine, [{ slot: 1, amount: 10000 }]);
  await setSetting('patti_max_bet_round', 12000);
  assert.equal((await api('POST', '/api/patti/bet', { token: u.token, body: { slot: 1, amount: 10000 } })).body.error.code, 'BET_LIMIT');
  await setSetting('patti_max_bet_round', 200000);
  const poor = await asMain('ppoor', true, 100);
  assert.equal((await api('POST', '/api/patti/bet', { token: poor.token, body: { slot: 0, amount: 500 } })).status, 402);
});

test('Patti: kartu dibagi, tangan menang dibayar 2,9x, taruhan ditutup', async () => {
  const u = await asMain('pwinner');
  const start = await coinsOf(u.id);
  for (let slot = 0; slot < 3; slot++) assert.equal((await api('POST', '/api/patti/bet', { token: u.token, body: { slot, amount: 1000 } })).status, 201);
  assert.equal(await coinsOf(u.id), start - 3000);
  await closeBetting();
  assert.equal((await api('POST', '/api/patti/bet', { token: u.token, body: { slot: 0, amount: 500 } })).body.error.code, 'BET_CLOSED');
  const s = (await api('GET', '/api/patti/state', { token: u.token })).body;
  assert.ok(['deal', 'result'].includes(s.round.phase));
  const result = s.round.result;
  assert.ok(result >= 0 && result < 3);
  assert.equal(s.round.hands.length, 3);
  s.round.hands.forEach((h) => { assert.equal(h.cards.length, 3); assert.ok(patti.HAND_NAMES.includes(h.name)); });
  // hasil sesuai urutan tangan pada kartu yang dibagikan
  const vals = s.round.hands.map((h) => patti.evalHand(h.cards.map((c) => card(c.rank, c.suit))));
  vals.forEach((v, k) => assert.ok(patti.compare(vals[result], v) >= 0 || k === result));
  assert.equal(await coinsOf(u.id), start - 3000 + 2900);
  assert.equal(s.my.bet, 3000);
  assert.equal(s.my.payout, 2900);
  const bets = (await db.query(`SELECT slot, payout FROM patti_bets WHERE user_id = $1`, [u.id])).rows;
  assert.equal(bets.filter((b) => Number(b.payout) > 0).length, 1);
  await db.query(`UPDATE patti_rounds SET ends_at = now() - interval '1 second'`);
  const s2 = (await api('GET', '/api/patti/state', { token: u.token })).body;
  assert.equal(s2.round.phase, 'bet');
  assert.notEqual(s2.round.id, s.round.id);
  assert.equal(s2.last.result, result);
  assert.equal(s2.last.payout, 2900);
  assert.equal(s2.history[0], result);
  const led = (await db.query(`SELECT reason FROM ledger WHERE user_id = $1 AND reason LIKE 'patti_%'`, [u.id])).rows;
  assert.equal(led.filter((l) => l.reason === 'patti_bet').length, 3);
  assert.equal(led.filter((l) => l.reason === 'patti_win').length, 1);
});

test('Patti: batas pembayaran per tangan', async () => {
  await db.query(`UPDATE patti_rounds SET ends_at = now() - interval '1 second'`);
  await setSetting('patti_max_exposure', 20000);
  const u = await asMain('pexposure');
  // 10.000 x 2,9 = 29.000 > 20.000 ditolak; 1.000 x 2,9 = 2.900 aman
  assert.equal((await api('POST', '/api/patti/bet', { token: u.token, body: { slot: 0, amount: 10000 } })).body.error.code, 'SLOT_FULL');
  assert.equal((await api('POST', '/api/patti/bet', { token: u.token, body: { slot: 0, amount: 1000 } })).status, 201);
  await setSetting('patti_max_exposure', 5000000);
});

test('Patti: kemenangan diumumkan hanya di room tempat pemain bermain', async () => {
  await db.query(`UPDATE patti_rounds SET ends_at = now() - interval '1 second'`);
  await setSetting('patti_win_notify_min', 1);
  await makeHost('pattlivea');
  await makeHost('pattliveb');
  const startLive = async (name) => {
    const a = await api('POST', '/api/live/start', { token: await login(name), body: {} });
    await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [a.body.id]);
    return a.body.id;
  };
  const liveA = await startLive('pattlivea');
  const liveB = await startLive('pattliveb');
  const viewer = await register('pattviewerb');
  const sv = await connect(viewer.token);
  await new Promise((r) => sv.emit('live:join', { id: liveB, fresh: true }, r));
  const got = [];
  sv.on('live:announce', (e) => got.push(e));
  const u = await asMain('proomwinner');
  for (let slot = 0; slot < 3; slot++) assert.equal((await api('POST', '/api/patti/bet', { token: u.token, body: { slot, amount: 1000, liveId: liveA } })).status, 201);
  await closeBetting();
  await api('GET', '/api/patti/state', { token: u.token });
  const chatA = (await api('GET', `/api/live/${liveA}`, { token: u.token })).body.chat || [];
  const chatB = (await api('GET', `/api/live/${liveB}`, { token: u.token })).body.chat || [];
  const line = chatA.find((m) => m.parkWin);
  assert.ok(line, 'baris kemenangan ada di room A');
  assert.equal(line.parkWin.coins, 2900);
  assert.equal(line.parkWin.game, 'Teen Patti');
  assert.match(line.body, /dari game Teen Patti$/);
  assert.equal(chatB.some((m) => m.parkWin), false);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(got.filter((e) => e.kind === 'park').length, 1);
  sv.close();
  await setSetting('patti_win_notify_min', 5000);
});
