/**
 * Game Slot 77: mesin (RTP, pengali), taruhan, batas kemenangan, level, pengumuman.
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


const engine = require('../src/services/slotsEngine');
const asMain = async (name, level5 = true, coins = 100000000) => {
  const u = await register(name);
  await db.query(`UPDATE users SET coins = $2, topup_total = $3 WHERE id = $1`, [u.id, coins, level5 ? 300000 : 0]);
  return u;
};
const coinsOf = async (id) => Number((await db.query(`SELECT coins FROM users WHERE id = $1`, [id])).rows[0].coins);

test('Slot mesin: tiga sama, campuran BAR, pasangan dari kiri, RTP', () => {
  const S = engine.SYMBOLS, i = (n) => S.indexOf(n);
  const ev = (...n) => engine.evaluate(n.map(i));
  assert.deepEqual(ev('seven', 'seven', 'seven'), { mult: 70, kind: 'triple' });
  assert.equal(ev('barRed', 'barRed', 'barRed').mult, 20);
  assert.equal(ev('apple', 'apple', 'apple').mult, 5);
  assert.deepEqual(ev('barRed', 'barBlue', 'barGreen'), { mult: 4.5, kind: 'mixed' });
  assert.equal(ev('barGreen', 'barRed', 'barRed').mult, 4.5, 'tiga BAR campuran');
  assert.deepEqual(ev('seven', 'seven', 'bell'), { mult: 4, kind: 'pair' });
  assert.equal(ev('barBlue', 'barBlue', 'apple').mult, 3);
  assert.equal(ev('apple', 'apple', 'bell').mult, 0.5);
  assert.equal(ev('bell', 'seven', 'seven').mult, 0, 'pasangan harus dari gulungan kiri');
  assert.equal(ev('seven', 'bell', 'seven').mult, 0);
  assert.equal(ev('barRed', 'barBlue', 'apple').mult, 0);
  assert.ok(Math.abs(engine.rtp() - 0.96) < 0.01, `rtp ${engine.rtp()}`);
  for (let k = 0; k < 500; k++) {
    const r = engine.spin(100);
    assert.equal(r.reels.length, 3);
    assert.equal(r.win, Math.floor(100 * r.mult));
  }
});

test('Slot: level di bawah 5 ditolak, taruhan tidak valid ditolak', async () => {
  const low = await asMain('slotlow', false);
  assert.equal((await api('GET', '/api/slots/state', { token: low.token })).body.error.code, 'LEVEL_TOO_LOW');
  assert.equal((await api('POST', '/api/slots/spin', { token: low.token, body: { bet: 500 } })).status, 403);
  const ok = await asMain('slotok');
  assert.equal((await api('POST', '/api/slots/spin', { token: ok.token, body: { bet: 777 } })).status, 400);
  const host = await makeHost('slothost');
  assert.equal((await api('GET', '/api/slots/state', { token: host.token })).status, 403);
  await setSetting('slots_enabled', 0);
  assert.equal((await api('GET', '/api/slots/state', { token: ok.token })).body.error.code, 'SLOTS_OFF');
  await setSetting('slots_enabled', 1);
  const poor = await asMain('slotpoor', true, 50);
  assert.equal((await api('POST', '/api/slots/spin', { token: poor.token, body: { bet: 500 } })).status, 402);
});

test('Slot: saldo = awal - taruhan + menang, tercatat di riwayat saldo', async () => {
  const u = await asMain('slotspin');
  const start = await coinsOf(u.id);
  let net = 0;
  for (const bet of [500, 1000, 5000, 10000, 30000, 50000]) {
    const r = await api('POST', '/api/slots/spin', { token: u.token, body: { bet } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.reels.length, 3);
    assert.equal(r.body.win, Math.floor(bet * r.body.mult));
    net += r.body.win - bet;
    assert.equal(r.body.coins, start + net);
  }
  assert.equal(await coinsOf(u.id), start + net);
  const led = (await db.query(`SELECT reason, amount FROM ledger WHERE user_id = $1 AND reason LIKE 'slots_%'`, [u.id])).rows;
  assert.equal(led.filter((l) => l.reason === 'slots_bet').length, 6);
  assert.equal(led.reduce((a, l) => a + Number(l.amount), 0), net);
  const s = (await api('GET', '/api/slots/state', { token: u.token })).body;
  assert.equal(s.history.length, 6);
  assert.equal(s.todayNet, net);
  assert.equal(s.bets.length, 6);
});

test('Slot: kemenangan dibatasi slots_max_win', async () => {
  const u = await asMain('slotcap');
  await setSetting('slots_max_win', 1000);
  let capped = false;
  for (let k = 0; k < 400 && !capped; k++) {
    const r = await api('POST', '/api/slots/spin', { token: u.token, body: { bet: 500 } });
    assert.ok(r.body.win <= 1000);
    if (r.body.capped) capped = true;
  }
  await setSetting('slots_max_win', 5000000);
  assert.ok(capped, 'kemenangan besar terpotong');
});

test('Slot: kemenangan diumumkan di room tempat bermain', async () => {
  await setSetting('slots_win_notify_min', 1);
  const host = await makeHost('slotlivehost');
  const tok = (await api('POST', '/api/auth/login', { body: { login: 'slotlivehost', password: 'rahasia123' } })).body.accessToken;
  const a = await api('POST', '/api/live/start', { token: tok, body: {} });
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [a.body.id]);
  const u = await asMain('slotwinner');
  let won = null;
  for (let k = 0; k < 200 && !won; k++) {
    const r = await api('POST', '/api/slots/spin', { token: u.token, body: { bet: 500, liveId: a.body.id } });
    if (r.body.win > 0) won = r.body.win;
  }
  assert.ok(won);
  const chat = (await api('GET', `/api/live/${a.body.id}`, { token: u.token })).body.chat || [];
  const line = chat.find((m) => m.parkWin);
  assert.ok(line, 'baris kemenangan ada');
  assert.match(line.body, /Selamat slotwinner mendapatkan \d+ coin dari game Slot 77/);
  await setSetting('slots_win_notify_min', 50000);
});
