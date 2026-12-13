/**
 * Game Taman: level minimal, taruhan, undian hasil, pembayaran, batas pengaman.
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

const park = require('../src/services/park');
const asMain = async (name, level5 = true, coins = 1000000) => {
  const u = await register(name);
  await db.query(`UPDATE users SET coins = $2, topup_total = $3 WHERE id = $1`, [u.id, coins, level5 ? 300000 : 0]);
  return u;
};
const coinsOf = async (id) => Number((await db.query(`SELECT coins FROM users WHERE id = $1`, [id])).rows[0].coins);
const closeBetting = () => db.query(`UPDATE park_rounds SET bet_until = now() - interval '1 second', ends_at = now() + interval '8 seconds' WHERE ends_at > now()`);

test('Semua game terbuka mulai level 2 (satu pengaturan game_min_level)', async () => {
  const lv1 = await register('lvsatu');
  await db.query(`UPDATE users SET coins = 1000000, topup_total = 2000 WHERE id = $1`, [lv1.id]);
  const lv2 = await register('lvdua');
  await db.query(`UPDATE users SET coins = 1000000, topup_total = 30000 WHERE id = $1`, [lv2.id]);
  for (const g of ['park', 'gem', 'slots', 'candy', 'luck', 'patti']) {
    assert.equal((await api('GET', `/api/${g}/state`, { token: lv1.token })).body.error?.code, 'LEVEL_TOO_LOW', g);
    assert.equal((await api('GET', `/api/${g}/state`, { token: lv2.token })).status, 200, g);
  }
  // app memakai angka ini untuk menampilkan ikon game
  const me = await api('GET', '/api/me', { token: lv2.token });
  assert.equal((me.body.user || me.body).membership.gameMinLevel, 2);
});

test('Taman: level di bawah minimal dan host ditolak', async () => {
  const low = await asMain('lowlvl', false);
  assert.equal((await api('GET', '/api/park/state', { token: low.token })).body.error.code, 'LEVEL_TOO_LOW');
  assert.equal((await api('POST', '/api/park/bet', { token: low.token, body: { slot: 0, amount: 500 } })).status, 403);
  const host = await makeHost('parkhost');
  assert.equal((await api('GET', '/api/park/state', { token: host.token })).status, 403);
  await setSetting('park_enabled', 0);
  const ok = await asMain('offuser');
  assert.equal((await api('GET', '/api/park/state', { token: ok.token })).body.error.code, 'PARK_OFF');
  await setSetting('park_enabled', 1);
});

test('Taman: taruhan memotong koin, validasi, batas per ronde', async () => {
  const u = await asMain('bettor');
  const s = (await api('GET', '/api/park/state', { token: u.token })).body;
  assert.equal(s.round.phase, 'bet');
  assert.equal(s.slots.length, 8);
  assert.equal(s.coins, 1000000);
  assert.equal((await api('POST', '/api/park/bet', { token: u.token, body: { slot: 9, amount: 500 } })).status, 400);
  assert.equal((await api('POST', '/api/park/bet', { token: u.token, body: { slot: 1, amount: 777 } })).status, 400);
  const r = await api('POST', '/api/park/bet', { token: u.token, body: { slot: 4, amount: 5000 } });
  assert.equal(r.status, 201);
  assert.equal(await coinsOf(u.id), 995000);
  const s2 = (await api('GET', '/api/park/state', { token: u.token })).body;
  assert.deepEqual(s2.mine, [{ slot: 4, amount: 5000 }]);
  await setSetting('park_max_bet_round', 6000);
  assert.equal((await api('POST', '/api/park/bet', { token: u.token, body: { slot: 4, amount: 5000 } })).body.error.code, 'BET_LIMIT');
  await setSetting('park_max_bet_round', 200000);
  // maksimal 6 gambar berbeda per ronde; gambar yang sudah dipasang tetap boleh ditambah
  assert.equal(s2.maxSlots, 6);
  for (const slot of [0, 1, 2, 3, 5]) assert.equal((await api('POST', '/api/park/bet', { token: u.token, body: { slot, amount: 500 } })).status, 201);
  assert.equal((await api('POST', '/api/park/bet', { token: u.token, body: { slot: 6, amount: 500 } })).body.error.code, 'SLOT_LIMIT');
  assert.equal((await api('POST', '/api/park/bet', { token: u.token, body: { slot: 4, amount: 500 } })).status, 201);
  await setSetting('park_max_slots', 8); // uji berikutnya bertaruh di semua slot
  // saldo kurang
  const poor = await asMain('poorbettor', true, 100);
  assert.equal((await api('POST', '/api/park/bet', { token: poor.token, body: { slot: 4, amount: 500 } })).status, 402);
});

test('Taman: hasil diundi, pemenang dibayar sesuai pengali, taruhan ditutup', async () => {
  const u = await asMain('winner');
  const start = await coinsOf(u.id);
  for (let slot = 0; slot < 8; slot++) assert.equal((await api('POST', '/api/park/bet', { token: u.token, body: { slot, amount: 500 } })).status, 201);
  assert.equal(await coinsOf(u.id), start - 4000);
  await closeBetting();
  assert.equal((await api('POST', '/api/park/bet', { token: u.token, body: { slot: 0, amount: 500 } })).body.error.code, 'BET_CLOSED');
  const s = (await api('GET', '/api/park/state', { token: u.token })).body;
  assert.ok(['spin', 'result'].includes(s.round.phase));
  const result = s.round.result;
  assert.ok(result >= 0 && result < 8);
  // tepat satu slot menang: 500 x pengali
  assert.equal(await coinsOf(u.id), start - 4000 + 500 * park.SLOTS[result].mult);
  assert.equal(s.my.bet, 4000);
  assert.equal(s.my.payout, 500 * park.SLOTS[result].mult);
  assert.equal(s.winners.length >= 1, true);
  assert.equal(s.winners[0].payout >= s.my.payout || s.winners[0].id !== u.id, true);
  const bets = (await db.query(`SELECT slot, payout FROM park_bets WHERE user_id = $1`, [u.id])).rows;
  assert.equal(bets.filter((b) => Number(b.payout) > 0).length, 1);
  // ronde baru dimulai setelah ronde ini selesai; hasil ronde lalu muncul di "last"
  await db.query(`UPDATE park_rounds SET ends_at = now() - interval '1 second'`);
  const s2 = (await api('GET', '/api/park/state', { token: u.token })).body;
  assert.equal(s2.round.phase, 'bet');
  assert.notEqual(s2.round.id, s.round.id);
  assert.equal(s2.last.result, result);
  assert.equal(s2.last.bet, 4000);
  assert.equal(s2.last.payout, 500 * park.SLOTS[result].mult);
  assert.equal(s2.history[0], result);
  // riwayat saldo tercatat
  const led = (await db.query(`SELECT reason, amount FROM ledger WHERE user_id = $1 AND reason LIKE 'park_%' ORDER BY id`, [u.id])).rows;
  assert.equal(led.filter((l) => l.reason === 'park_bet').length, 8);
  assert.equal(led.filter((l) => l.reason === 'park_win').length, 1);
});

test('Taman: batas pembayaran per slot', async () => {
  await db.query(`UPDATE park_rounds SET ends_at = now() - interval '1 second'`);
  await setSetting('park_max_exposure', 20000);
  const u = await asMain('exposure');
  // slot 0 (x45): 500 x 45 = 22.500 > 20.000 ditolak; slot 4 (x5): 1.000 x 5 = 5.000 aman
  assert.equal((await api('POST', '/api/park/bet', { token: u.token, body: { slot: 0, amount: 500 } })).body.error.code, 'SLOT_FULL');
  assert.equal((await api('POST', '/api/park/bet', { token: u.token, body: { slot: 4, amount: 1000 } })).status, 201);
  await setSetting('park_max_exposure', 5000000);
});

test('Taman: peluang sebanding 1/pengali, RTP sama di semua slot', () => {
  const sum = park.SLOTS.reduce((a, s) => a + 1 / s.mult, 0);
  const rtp = 1 / sum;
  assert.ok(rtp > 0.95 && rtp < 1);
});

test('Taman: kemenangan diumumkan hanya di room tempat pemain bermain', async () => {
  await db.query(`UPDATE park_rounds SET ends_at = now() - interval '1 second'`);
  await setSetting('park_win_notify_min', 1);
  const hostA = await makeHost('parklivea');
  const hostB = await makeHost('parkliveb');
  const startLive = async (h) => {
    const a = await api('POST', '/api/live/start', { token: (await api('POST', '/api/auth/login', { body: { login: h.name, password: 'rahasia123' } })).body.accessToken, body: {} });
    await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [a.body.id]);
    return a.body.id;
  };
  const liveA = await startLive({ name: 'parklivea' });
  const liveB = await startLive({ name: 'parkliveb' });
  const { io: ioClient } = require('socket.io-client');
  const viewer = await register('parkviewerb');
  const sv = await new Promise((resolve, reject) => {
    const s = ioClient(base, { auth: { token: viewer.token }, transports: ['websocket'] });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
  await new Promise((r) => sv.emit('live:join', { id: liveB, fresh: true }, r));
  const got = [];
  sv.on('live:announce', (e) => got.push(e));
  const u = await asMain('roomwinner');
  for (let slot = 0; slot < 8; slot++) assert.equal((await api('POST', '/api/park/bet', { token: u.token, body: { slot, amount: 500, liveId: liveA } })).status, 201);
  await closeBetting();
  const s = (await api('GET', '/api/park/state', { token: u.token })).body;
  const win = 500 * park.SLOTS[s.round.result].mult;
  const chatA = (await api('GET', `/api/live/${liveA}`, { token: u.token })).body.chat || [];
  const chatB = (await api('GET', `/api/live/${liveB}`, { token: u.token })).body.chat || [];
  const line = chatA.find((m) => m.parkWin);
  assert.ok(line, 'baris kemenangan ada di room A');
  assert.equal(line.parkWin.coins, win);
  assert.match(line.body, /Selamat roomwinner mendapatkan \d+ coin dari game Gready Park/);
  assert.equal(chatB.some((m) => m.parkWin), false, 'tidak masuk ke room lain');
  // pil hijau tampil di semua room live (penonton di room B ikut menerima)
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(got.filter((e) => e.kind === 'park').length, 1);
  assert.equal(got[0].coins, win);
  sv.close();
  // taruhan tanpa room (atau room tidak live) tidak diumumkan
  await db.query(`UPDATE park_rounds SET ends_at = now() - interval '1 second'`);
  const u2 = await asMain('noroomwinner');
  for (let slot = 0; slot < 8; slot++) await api('POST', '/api/park/bet', { token: u2.token, body: { slot, amount: 500, liveId: 999999 } });
  await closeBetting();
  await api('GET', '/api/park/state', { token: u2.token });
  const chatA2 = (await api('GET', `/api/live/${liveA}`, { token: u.token })).body.chat || [];
  assert.equal(chatA2.filter((m) => m.parkWin).length, 1);
  await setSetting('park_win_notify_min', 5000);
});
