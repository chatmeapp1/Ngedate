/**
 * Game Lucky Gem: mesin (garis, wild), taruhan, biaya ekstra, batas kemenangan, level.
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


const engine = require('../src/services/gemEngine');
const gem = require('../src/services/gem');
const asMain = async (name, level5 = true, coins = 100000000) => {
  const u = await register(name);
  await db.query(`UPDATE users SET coins = $2, topup_total = $3 WHERE id = $1`, [u.id, coins, level5 ? 300000 : 0]);
  return u;
};
const coinsOf = async (id) => Number((await db.query(`SELECT coins FROM users WHERE id = $1`, [id])).rows[0].coins);

test('Gem mesin: garis pembayaran dan wild', () => {
  const g = (a, b, c) => [a, b, c];
  // semua J: 5 garis x 0,4 = 2
  assert.equal(engine.evalLines([g('J', 'J', 'J'), g('J', 'J', 'J'), g('J', 'J', 'J')]).sum, 2);
  // semua wild: 5 garis x 5 = 25
  assert.equal(engine.evalLines([g('wild', 'wild', 'wild'), g('wild', 'wild', 'wild'), g('wild', 'wild', 'wild')]).sum, 25);
  // baris tengah merah-wild-merah = merah x4; baris lain tidak sama
  const grid = [g('A', 'red', 'K'), g('Q', 'wild', 'J'), g('K', 'red', 'A')];
  const r = engine.evalLines(grid);
  assert.deepEqual(r.lines.map((l) => [l.line, l.symbol]), [[1, 'red'], [4, 'A'], [5, 'K']]);
  assert.ok(Math.abs(r.sum - 7.6) < 1e-9);
  // wild menggantikan simbol pertama: wild, A, A di garis atas = A x2
  const r2 = engine.evalLines([g('wild', 'K', 'J'), g('A', 'Q', 'J'), g('A', 'Q', 'J')]);
  assert.equal(r2.lines.find((l) => l.line === 2).symbol, 'A');
});

test('Gem mesin: biaya taruhan ekstra 1,5x dan roda khusus tanpa 1x', () => {
  assert.equal(engine.spin(10000, true).cost, 15000);
  assert.equal(engine.spin(10000, false).cost, 10000);
  for (let i = 0; i < 3000; i++) {
    const r = engine.spin(500, true);
    assert.ok(!r.strip.includes(1) || r.strip[1] !== 1, 'tengah tidak 1x pada mode ekstra');
    if (r.strip[1] !== 'wheel') assert.notEqual(r.mult, 1);
  }
});

test('Gem: level di bawah 5 ditolak, taruhan tidak valid ditolak', async () => {
  const low = await asMain('gemlow', false);
  assert.equal((await api('GET', '/api/gem/state', { token: low.token })).body.error.code, 'LEVEL_TOO_LOW');
  assert.equal((await api('POST', '/api/gem/spin', { token: low.token, body: { bet: 500 } })).status, 403);
  const ok = await asMain('gemok');
  assert.equal((await api('POST', '/api/gem/spin', { token: ok.token, body: { bet: 777 } })).status, 400);
  const host = await makeHost('gemhost');
  assert.equal((await api('GET', '/api/gem/state', { token: host.token })).status, 403);
  await setSetting('gem_enabled', 0);
  assert.equal((await api('GET', '/api/gem/state', { token: ok.token })).body.error.code, 'GEM_OFF');
  await setSetting('gem_enabled', 1);
});

test('Gem: saldo = awal - biaya + menang, tercatat di riwayat saldo', async () => {
  const u = await asMain('gemspin');
  const start = await coinsOf(u.id);
  let net = 0;
  for (const [bet, extra] of [[500, false], [1000, true], [10000, true], [30000, false], [50000, true]]) {
    const r = await api('POST', '/api/gem/spin', { token: u.token, body: { bet, extra } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.cost, extra ? bet * 1.5 : bet);
    assert.equal(r.body.grid.length, 3);
    assert.equal(r.body.grid[0].length, 3);
    assert.equal(r.body.strip.length, 3);
    net += r.body.win - r.body.cost;
    assert.equal(r.body.coins, start + net);
  }
  assert.equal(await coinsOf(u.id), start + net);
  const led = (await db.query(`SELECT reason, amount FROM ledger WHERE user_id = $1 AND reason LIKE 'gem_%'`, [u.id])).rows;
  assert.equal(led.filter((l) => l.reason === 'gem_bet').length, 5);
  assert.equal(led.reduce((a, l) => a + Number(l.amount), 0), net);
  const s = (await api('GET', '/api/gem/state', { token: u.token })).body;
  assert.equal(s.history.length, 5);
  assert.deepEqual(s.bets, [500, 1000, 10000, 30000, 50000]);
  assert.equal(s.todayNet, net);
});

test('Gem: kemenangan dibatasi gem_max_win dan saldo tidak cukup ditolak', async () => {
  await setSetting('gem_max_win', 1000);
  const u = await asMain('gemcap');
  let wins = 0;
  for (let i = 0; i < 150; i++) {
    const r = await api('POST', '/api/gem/spin', { token: u.token, body: { bet: 50000 } });
    assert.equal(r.status, 201);
    assert.ok(r.body.win <= 1000);
    if (r.body.win > 0) wins++;
  }
  assert.ok(wins > 5);
  await setSetting('gem_max_win', 5000000);
  const poor = await asMain('gempoor', true, 100);
  assert.equal((await api('POST', '/api/gem/spin', { token: poor.token, body: { bet: 500 } })).status, 402);
  assert.equal(await coinsOf(poor.id), 100);
});

test('Gem: kemenangan besar diumumkan di room tempat bermain saja', async () => {
  await setSetting('gem_win_notify_min', 1);
  const hostA = await makeHost('gemlivea');
  const hostB = await makeHost('gemliveb');
  const startLive = async (name) => {
    const tok = (await api('POST', '/api/auth/login', { body: { login: name, password: 'rahasia123' } })).body.accessToken;
    const a = await api('POST', '/api/live/start', { token: tok, body: {} });
    await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [a.body.id]);
    return a.body.id;
  };
  const liveA = await startLive('gemlivea');
  const liveB = await startLive('gemliveb');
  const u = await asMain('gemroom');
  let line = null;
  for (let i = 0; i < 300 && !line; i++) {
    await api('POST', '/api/gem/spin', { token: u.token, body: { bet: 500, liveId: liveA } });
    line = ((await api('GET', `/api/live/${liveA}`, { token: u.token })).body.chat || []).find((m) => m.parkWin);
  }
  assert.ok(line, 'baris kemenangan muncul di room A');
  assert.match(line.body, /dari game Lucky Gem$/);
  assert.equal(line.parkWin.game, 'Lucky Gem');
  assert.equal(((await api('GET', `/api/live/${liveB}`, { token: u.token })).body.chat || []).some((m) => m.parkWin), false);
  await setSetting('gem_win_notify_min', 50000);
});
