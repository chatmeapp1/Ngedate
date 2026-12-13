/**
 * Game Sweet Candy: mesin (cara menang, kombo, putaran gratis, RTP), taruhan, Taruhan Ekstra, Beli Fitur, batas kemenangan, level, pengumuman.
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


const engine = require('../src/services/candyEngine');
const asMain = async (name, level5 = true, coins = 100000000) => {
  const u = await register(name);
  await db.query(`UPDATE users SET coins = $2, topup_total = $3 WHERE id = $1`, [u.id, coins, level5 ? 300000 : 0]);
  return u;
};
const coinsOf = async (id) => Number((await db.query(`SELECT coins FROM users WHERE id = $1`, [id])).rows[0].coins);
const seeded = (a) => (n) => {
  a |= 0; a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
};

test('Candy mesin: cara menang kiri ke kanan, WILD pengganti, SCATTER tidak', () => {
  const filler = [[7, 7, 7, 7], [6, 6, 6, 6], [4, 4, 4, 4], [3, 3, 3, 3], [3, 3, 3, 3]];
  const g = (patch) => filler.map((col, c) => col.map((v, r) => (patch[`${c},${r}`] !== undefined ? patch[`${c},${r}`] : v)));
  // stroberi (0): kolom1 x2, kolom2 x1, kolom3 x1 => 2 cara, 3 kolom
  let ev = engine.evalWays(g({ '0,0': 0, '0,1': 0, '1,2': 0, '2,3': 0 }));
  assert.equal(ev.wins.length, 1);
  assert.deepEqual({ sym: ev.wins[0].sym, len: ev.wins[0].len, ways: ev.wins[0].ways }, { sym: 0, len: 3, ways: 2 });
  assert.equal(ev.wins[0].pay, engine.PARAMS.pay[0][0]);
  assert.equal(ev.del.size, 4);
  // WILD di kolom 2 ikut menghitung: 2 x 2 x 1 = 4 cara
  ev = engine.evalWays(g({ '0,0': 0, '0,1': 0, '1,2': 0, '1,0': engine.WILD, '2,3': 0 }));
  assert.equal(ev.wins[0].ways, 4);
  // celah di kolom 2 memutus kemenangan (contoh centang/silang di aturan)
  ev = engine.evalWays(g({ '0,0': 0, '0,1': 0, '2,2': 0, '3,3': 0 }));
  assert.equal(ev.wins.length, 0);
  // SCATTER tidak pernah menggantikan simbol
  ev = engine.evalWays(g({ '0,0': 0, '1,2': engine.SCATTER, '2,3': 0 }));
  assert.equal(ev.wins.length, 0);
  // kemenangan 5 kolom
  ev = engine.evalWays(g({ '0,0': 0, '1,1': 0, '2,2': 0, '3,3': 0, '4,0': 0 }));
  assert.equal(ev.wins[0].len, 5);
  assert.equal(ev.wins[0].pay, engine.PARAMS.pay[0][2]);
  // simbol emas = simbol biasa yang ikut menang
  ev = engine.evalWays(g({ '0,0': engine.GOLD, '1,1': 0, '2,2': 0 }));
  assert.equal(ev.wins[0].sym, 0);
});

test('Candy mesin: kombo, pengali, papan selalu penuh', () => {
  engine.setRng(seeded(42));
  try {
    let sawBig = false;
    let sawWild = false;
    for (let k = 0; k < 4000; k++) {
      const r = engine.play({ extra: k % 2 === 0 });
      let sum = 0;
      for (const s of [r.main, ...(r.free ? r.free.spins : [])]) {
        let step = 0;
        for (const t of s.steps) {
          step++;
          assert.ok(t.mult >= engine.LADDER[Math.min(step, 4) - 1], 'pengali tidak di bawah tangga');
          assert.equal(t.grid.length, 5);
          for (const col of t.grid) {
            assert.equal(col.length, 4);
            for (const v of col) assert.ok(Number.isInteger(v) && v >= 0, 'papan penuh');
          }
          assert.ok(t.remove.length >= 3);
          if (t.big.length) sawBig = true;
          if (t.wilds.length) sawWild = true;
        }
        sum += s.mult;
      }
      assert.ok(Math.abs(sum - r.mult) < 1e-9);
    }
    assert.ok(sawBig && sawWild, 'WILD kecil dan besar muncul');
  } finally {
    engine.setRng(null);
  }
});

test('Candy mesin: Taruhan Ekstra memunculkan emas hanya di kolom 2-4, Beli Fitur selalu masuk putaran gratis', () => {
  engine.setRng(seeded(7));
  try {
    let gold = 0;
    for (let k = 0; k < 3000; k++) {
      const g = engine.genGrid(true);
      for (let c = 0; c < 5; c++) for (const v of g[c]) if (v >= engine.GOLD) { gold++; assert.ok(c >= 1 && c <= 3, 'emas di kolom 2-4'); }
      const plain = engine.genGrid(false);
      for (const col of plain) for (const v of col) assert.ok(v < engine.GOLD);
    }
    assert.ok(gold > 0);
    for (let k = 0; k < 200; k++) {
      const r = engine.play({ buy: true, extra: k % 2 === 0 });
      assert.ok(r.main.scatters >= 3);
      assert.ok(r.free && r.free.spins.length >= engine.FREE_SPINS);
    }
    assert.equal(engine.costX({}), 1);
    assert.equal(engine.costX({ extra: true }), 1.5);
    assert.equal(engine.costX({ buy: true }), engine.PARAMS.buyX[0]);
    assert.equal(engine.costX({ buy: true, extra: true }), engine.PARAMS.buyX[1]);
  } finally {
    engine.setRng(null);
  }
});

test('Candy mesin: RTP semua mode sekitar 95% (simulasi)', () => {
  engine.setRng(seeded(2024));
  try {
    for (const mode of [{}, { extra: true }, { buy: true }, { buy: true, extra: true }]) {
      const n = mode.buy ? 15000 : 120000;
      let sum = 0;
      let zonk = 0;
      for (let k = 0; k < n; k++) {
        // seperti di server: setelah MAX_ZONK putaran kosong, putaran berikutnya dijamin menang (bukan Beli Fitur)
        const r = engine.play({ ...mode, forceWin: !mode.buy && zonk >= engine.MAX_ZONK });
        sum += r.mult;
        zonk = r.mult > 0 ? 0 : zonk + 1;
        assert.ok(zonk <= engine.MAX_ZONK);
      }
      const rtp = sum / n / engine.costX(mode);
      assert.ok(rtp > 0.7 && rtp < 1.2, `rtp ${JSON.stringify(mode)} = ${rtp}`);
    }
  } finally {
    engine.setRng(null);
  }
});

test('Candy: level di bawah 5 ditolak, taruhan tidak valid ditolak', async () => {
  const low = await asMain('candylow', false);
  assert.equal((await api('GET', '/api/candy/state', { token: low.token })).body.error.code, 'LEVEL_TOO_LOW');
  assert.equal((await api('POST', '/api/candy/spin', { token: low.token, body: { bet: 500 } })).status, 403);
  const ok = await asMain('candyok');
  assert.equal((await api('POST', '/api/candy/spin', { token: ok.token, body: { bet: 777 } })).status, 400);
  const host = await makeHost('candyhost');
  assert.equal((await api('GET', '/api/candy/state', { token: host.token })).status, 403);
  await setSetting('candy_enabled', 0);
  assert.equal((await api('GET', '/api/candy/state', { token: ok.token })).body.error.code, 'CANDY_OFF');
  await setSetting('candy_enabled', 1);
  const poor = await asMain('candypoor', true, 50);
  assert.equal((await api('POST', '/api/candy/spin', { token: poor.token, body: { bet: 100 } })).status, 402);
  // saldo cukup untuk taruhan biasa tapi kurang untuk Taruhan Ekstra / Beli Fitur
  const mid = await asMain('candymid', true, 120);
  assert.equal((await api('POST', '/api/candy/spin', { token: mid.token, body: { bet: 100, extra: true } })).status, 402);
  assert.equal((await api('POST', '/api/candy/spin', { token: mid.token, body: { bet: 100, buy: true } })).status, 402);
  assert.equal(await coinsOf(mid.id), 120);
});

test('Candy: saldo = awal - biaya + menang, biaya Taruhan Ekstra x1,5 dan Beli Fitur', async () => {
  const u = await asMain('candyspin');
  const start = await coinsOf(u.id);
  let net = 0;
  const plan = [
    { bet: 100, cost: 100 },
    { bet: 500, cost: 500 },
    { bet: 1000, extra: true, cost: 1500 },
    { bet: 10000, cost: 10000 },
    { bet: 100, buy: true, cost: 100 * engine.PARAMS.buyX[0] },
    { bet: 500, buy: true, extra: true, cost: 500 * engine.PARAMS.buyX[1] },
    { bet: 50000, extra: true, cost: 75000 },
  ];
  for (const p of plan) {
    const r = await api('POST', '/api/candy/spin', { token: u.token, body: { bet: p.bet, extra: !!p.extra, buy: !!p.buy } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.cost, p.cost);
    assert.equal(r.body.win, Math.floor(p.bet * r.body.mult));
    assert.equal(r.body.main.grid.length, 5);
    if (p.buy) assert.ok(r.body.free && r.body.free.spins.length >= 10);
    net += r.body.win - p.cost;
    assert.equal(r.body.coins, start + net);
  }
  assert.equal(await coinsOf(u.id), start + net);
  const led = (await db.query(`SELECT reason, amount FROM ledger WHERE user_id = $1 AND reason LIKE 'candy_%'`, [u.id])).rows;
  assert.equal(led.filter((l) => l.reason === 'candy_bet').length, plan.length);
  assert.equal(led.reduce((a, l) => a + Number(l.amount), 0), net);
  const s = (await api('GET', '/api/candy/state', { token: u.token })).body;
  assert.equal(s.history.length, plan.length);
  assert.equal(s.todayNet, net);
  assert.equal(s.bets.length, 6);
  assert.equal(s.extraX, 1.5);
});

test('Candy: setelah 7 putaran kosong berturut-turut, putaran ke-8 pasti menang', async () => {
  const u = await asMain('candyzonk');
  for (let i = 0; i < engine.MAX_ZONK; i++) {
    await db.query(`INSERT INTO candy_spins (user_id, bet, cost, win, result) VALUES ($1, 500, 500, 0, '{"buy":false}')`, [u.id]);
  }
  for (let k = 0; k < 5; k++) {
    const r = await api('POST', '/api/candy/spin', { token: u.token, body: { bet: 500 } });
    assert.equal(r.status, 201);
    assert.ok(r.body.win > 0, 'putaran ke-8 harus menang');
    // siapkan lagi 7 kosong untuk percobaan berikutnya
    for (let i = 0; i < engine.MAX_ZONK; i++) {
      await db.query(`INSERT INTO candy_spins (user_id, bet, cost, win, result) VALUES ($1, 500, 500, 0, '{"buy":false}')`, [u.id]);
    }
  }
});

test('Candy: Beli Fitur pertama minimal 2x harga, berikutnya minimal setengah harga', async () => {
  const u = await asMain('candybuy');
  const first = await api('POST', '/api/candy/spin', { token: u.token, body: { bet: 500, buy: true } });
  assert.equal(first.status, 201);
  assert.ok(first.body.win >= Math.floor(first.body.cost * engine.PARAMS.firstBuyX), `pertama ${first.body.win} / ${first.body.cost}`);
  for (let k = 0; k < 5; k++) {
    const r = await api('POST', '/api/candy/spin', { token: u.token, body: { bet: 500, buy: true } });
    assert.ok(r.body.win >= Math.floor(r.body.cost * engine.PARAMS.buyBonus), `beli ${r.body.win} / ${r.body.cost}`);
  }
});

test('Candy: kemenangan dibatasi candy_max_win', async () => {
  const u = await asMain('candycap');
  await setSetting('candy_max_win', 1000);
  let capped = false;
  for (let k = 0; k < 40 && !capped; k++) {
    const r = await api('POST', '/api/candy/spin', { token: u.token, body: { bet: 500, buy: true } });
    assert.ok(r.body.win <= 1000);
    if (r.body.capped) capped = true;
  }
  await setSetting('candy_max_win', 5000000);
  assert.ok(capped, 'kemenangan besar terpotong');
});

test('Candy: kemenangan diumumkan di room tempat bermain', async () => {
  await setSetting('candy_win_notify_min', 1);
  const host = await makeHost('candylivehost');
  const tok = (await api('POST', '/api/auth/login', { body: { login: 'candylivehost', password: 'rahasia123' } })).body.accessToken;
  const a = await api('POST', '/api/live/start', { token: tok, body: {} });
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [a.body.id]);
  const u = await asMain('candywinner');
  let won = null;
  for (let k = 0; k < 200 && !won; k++) {
    const r = await api('POST', '/api/candy/spin', { token: u.token, body: { bet: 500, liveId: a.body.id } });
    if (r.body.win > 0) won = r.body.win;
  }
  assert.ok(won);
  const chat = (await api('GET', `/api/live/${a.body.id}`, { token: u.token })).body.chat || [];
  const line = chat.find((m) => m.parkWin);
  assert.ok(line, 'baris kemenangan ada');
  assert.match(line.body, /Selamat candywinner mendapatkan \d+ coin dari game Sweet Candy/);
  await setSetting('candy_win_notify_min', 50000);
});
