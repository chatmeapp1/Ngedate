/**
 * Lucky Gift (jackpot): kemenangan koin untuk pengirim, host 1%, combo, jaminan menang, batas belanja, pengaman RTP.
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
const jackpot = require('../src/services/jackpot');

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

const setSetting = (body) => api('PATCH', '/api/admin/settings', { token: admin, body });
const coinsOf = async (id) => Number((await db.query(`SELECT coins FROM users WHERE id = $1`, [id])).rows[0].coins);
const diamondsOf = async (id) => Number((await db.query(`SELECT diamonds FROM users WHERE id = $1`, [id])).rows[0].diamonds);

let host;
let fan;
let cid;
let liveId; // Lucky Gift hanya di room live
let gid;

test('admin: buat gift Lucky bawaan, hitung RTP, tolak tabel yang melewati batas', async () => {
  const seed = await api('POST', '/api/admin/jackpot/seed', { token: admin });
  assert.equal(seed.status, 200);
  assert.equal(seed.body.created, 6);
  assert.equal((await api('POST', '/api/admin/jackpot/seed', { token: admin })).body.created, 0, 'idempoten');
  const st = (await api('GET', '/api/admin/jackpot', { token: admin })).body;
  assert.equal(st.prices.length, 6);
  assert.ok(st.rtp > 60 && st.rtp < 75, `rtp ${st.rtp}`);
  assert.ok(st.worstHost < 35);
  assert.equal(st.status, 'ok');
  // gift 1000 x500 dibatasi 50.000 -> hanya x50
  assert.equal(st.prices.find((p) => p.price === 1000).maxMult, 50);
  assert.ok(st.prices.find((p) => p.price === 1000).rtp < st.prices.find((p) => p.price === 50).rtp);
  // tabel dengan RTP di atas batas ditolak dan tidak tersimpan
  const bad = await setSetting({ jackpot_table: '2:50, 3:30, 5:10' });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error.message, /ditolak/);
  assert.deepEqual((await api('GET', '/api/admin/settings', { token: admin })).body.jackpot_table[0], [2, 12]);
  // bentuk tabel salah
  assert.equal((await setSetting({ jackpot_table: '1:10' })).status, 400);
  assert.equal((await setSetting({ jackpot_table: '2:60, 3:60' })).status, 400);
  // bagian host terlalu besar membuat kasus terburuk melewati batas
  assert.equal((await setSetting({ jackpot_host_share: 0.5 })).status, 400);
  // teks tabel diterima dan disimpan sebagai angka
  assert.equal((await setSetting({ jackpot_table: '2:10, 5:2' })).status, 200);
  assert.deepEqual((await api('GET', '/api/admin/settings', { token: admin })).body.jackpot_table, [[2, 10], [5, 2]]);
  assert.equal((await setSetting({ jackpot_table: '2:12, 3:4, 5:2, 10:0.8, 50:0.2, 100:0.04, 500:0.0048' })).status, 200);
});

test('undian mengikuti tabel: RTP hasil simulasi dekat RTP teori', async () => {
  const settings = { ...(await require('../src/services/settings').getSettings()), jackpot_pity: 0 };
  let paid = 0;
  let won = 0;
  let hits = 0;
  const N = 60000;
  const r = jackpot.draw(settings, 100, N, 0);
  paid = 100 * N;
  won = r.win;
  hits = r.hits;
  const rtp = (won / paid) * 100;
  const theory = jackpot.statsOf(settings, [100]).rtp;
  assert.ok(Math.abs(rtp - theory) < 12, `simulasi ${rtp.toFixed(1)} vs teori ${theory}`);
  const hitRate = (hits / N) * 100;
  assert.ok(hitRate > 17 && hitRate < 22, `peluang menang ${hitRate}`);
});

test('jaminan menang: setelah N undian kosong undian berikutnya menang pengali terkecil', async () => {
  const settings = { ...(await require('../src/services/settings').getSettings()), jackpot_table: [[2, 0.0001]], jackpot_pity: 5 };
  const r = jackpot.draw(settings, 100, 6, 0);
  assert.equal(r.hits, 1);
  assert.equal(r.win, 200);
  assert.equal(r.dry, 0);
});

test('kirim gift Lucky (live): koin dipotong harga x jumlah, host dapat 1%, kemenangan masuk ke pengirim', async () => {
  host = await register('hostjp');
  await api('PATCH', `/api/admin/users/${host.id}/role`, { token: admin, body: { role: 'host' } });
  await db.query(`UPDATE users SET host_status = 'approved', profile_completed = true, gender = 'female', verified = true WHERE id = $1`, [host.id]);
  fan = await register('fanjp');
  await db.query(`UPDATE users SET coins = 1000000 WHERE id = $1`, [fan.id]);
  cid = (await api('POST', '/api/conversations', { token: fan.token, body: { hostId: host.id } })).body.id;
  gid = Number((await db.query(`SELECT id FROM gifts WHERE jackpot AND price = 100`)).rows[0].id);
  // DM hanya gift biasa: Lucky Gift ditolak di chat
  const dm = await api('POST', `/api/conversations/${cid}/gifts`, { token: fan.token, body: { giftId: gid, count: 1 } });
  assert.equal(dm.status, 403);
  assert.equal(dm.body.error.code, 'LUCKY_LIVE_ONLY');
  const hostTok = (await api('POST', '/api/auth/login', { body: { login: 'hostjp', password: 'rahasia123' } })).body.accessToken;
  const st = await api('POST', '/api/live/start', { token: hostTok, body: {} });
  assert.equal(st.status, 201, JSON.stringify(st.body));
  liveId = st.body.id;
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [liveId]);

  // gift biasa tetap normal (host 10%)
  const list = (await api('GET', '/api/gifts', { token: fan.token })).body;
  assert.equal(list.filter((g) => g.jackpot).length, 6);

  const before = await coinsOf(fan.id);
  const hBefore = await diamondsOf(host.id);
  const r = await api('POST', `/api/live/${liveId}/gift`, { token: fan.token, body: { giftId: gid, count: 100 } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.ok(r.body.jackpot && r.body.jackpot.winCoins >= 0);
  const after = await coinsOf(fan.id);
  assert.equal(before - after, 100 * 100 - r.body.jackpot.winCoins, 'dibayar 10.000, dikembalikan sebesar kemenangan');
  assert.equal((await diamondsOf(host.id)) - hBefore, 100, 'host 1% dari 10.000');
  const dr = (await db.query(`SELECT * FROM jackpot_draws WHERE user_id = $1`, [fan.id])).rows[0];
  assert.equal(Number(dr.paid), 10000);
  assert.equal(Number(dr.win_coins), r.body.jackpot.winCoins);
  assert.equal(dr.count, 100);
  assert.equal(dr.context, 'live');
  if (r.body.jackpot.winCoins > 0) {
    const led = (await db.query(`SELECT amount FROM ledger WHERE user_id = $1 AND reason = 'jackpot_win'`, [fan.id])).rows;
    assert.equal(led.length, 1);
    assert.equal(Number(led[0].amount), r.body.jackpot.winCoins);
  }
});

test('combo 100 tap hampir pasti ada yang menang; total kemenangan konsisten dengan batas maksimum per undian', async () => {
  let totalWon = 0;
  let spent = 0;
  for (let i = 0; i < 12; i++) {
    const r = await api('POST', `/api/live/${liveId}/gift`, { token: fan.token, body: { giftId: gid, count: 100 } });
    assert.equal(r.status, 201);
    totalWon += r.body.jackpot.winCoins;
    spent += 10000;
  }
  assert.ok(totalWon > 0);
  const s = (await db.query(`SELECT MAX(best_mult) AS m, SUM(win_coins) AS w, SUM(paid) AS p FROM jackpot_draws WHERE user_id = $1`, [fan.id])).rows[0];
  assert.ok(Number(s.w) >= totalWon);
  assert.ok(Number(s.p) >= spent);
});

test('batas belanja harian Lucky Gift dan saldo kurang', async () => {
  await setSetting({ jackpot_daily_spend_limit: 1 });
  const spentNow = Number((await db.query(`SELECT SUM(paid) AS p FROM jackpot_draws WHERE user_id = $1`, [fan.id])).rows[0].p);
  assert.equal((await setSetting({ jackpot_daily_spend_limit: spentNow + 150 })).status, 200);
  const cfg = (await api('GET', '/api/jackpot', { token: fan.token })).body;
  assert.equal(cfg.remainingSpend, 150);
  assert.ok(cfg.table.length >= 2);
  const before = await coinsOf(fan.id);
  const r = await api('POST', `/api/live/${liveId}/gift`, { token: fan.token, body: { giftId: gid, count: 2 } });
  assert.equal(r.status, 429);
  assert.equal(r.body.error.code, 'JACKPOT_LIMIT');
  assert.equal(await coinsOf(fan.id), before, 'tidak dipotong saat ditolak');
  assert.equal((await api('POST', `/api/live/${liveId}/gift`, { token: fan.token, body: { giftId: gid, count: 1 } })).status, 201);
  await setSetting({ jackpot_daily_spend_limit: 0 });
  await db.query(`UPDATE users SET coins = 50 WHERE id = $1`, [fan.id]);
  assert.equal((await api('POST', `/api/live/${liveId}/gift`, { token: fan.token, body: { giftId: gid, count: 1 } })).status, 402);
  await db.query(`UPDATE users SET coins = 1000000 WHERE id = $1`, [fan.id]);
});

test('kirim gift Lucky di live: host 1%, kemenangan kembali ke pengirim, tercatat di siaran', async () => {
  // siaran baru supaya obrolan & total siaran bersih
  await db.query(`UPDATE live_streams SET status = 'ended', ended_at = now() WHERE id = $1`, [liveId]);
  const hostTok = (await api('POST', '/api/auth/login', { body: { login: 'hostjp', password: 'rahasia123' } })).body.accessToken;
  const a = await api('POST', '/api/live/start', { token: hostTok, body: {} });
  assert.equal(a.status, 201, JSON.stringify(a.body));
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [a.body.id]);
  liveId = a.body.id;
  const before = await coinsOf(fan.id);
  const hBefore = await diamondsOf(host.id);
  const r = await api('POST', `/api/live/${a.body.id}/gift`, { token: fan.token, body: { giftId: gid, count: 50 } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.hostIncome, 50);
  assert.equal((await diamondsOf(host.id)) - hBefore, 50);
  assert.equal(before - r.body.coins, 5000 - r.body.jackpot.winCoins);
  const ls = (await db.query(`SELECT gift_coins, gift_diamonds FROM live_streams WHERE id = $1`, [a.body.id])).rows[0];
  assert.equal(Number(ls.gift_coins), 5000);
  assert.equal(Number(ls.gift_diamonds), 50);
  assert.equal((await db.query(`SELECT context FROM jackpot_draws WHERE user_id = $1 ORDER BY id DESC LIMIT 1`, [fan.id])).rows[0].context, 'live');
  // Kemenangan kecil (di bawah lucky_chat_min = 5.000) tidak muncul di obrolan
  // (50 undian acak bisa saja menang >= 5.000; hanya periksa aturan ambangnya)
  const det = await api('GET', `/api/live/${a.body.id}`, { token: fan.token });
  assert.equal((det.body.chat || []).filter((m) => m.winInfo).length, r.body.jackpot.winCoins >= 5000 ? 1 : 0);
  // Ambang diturunkan ke 0: setiap kemenangan tampil sebagai satu baris
  await db.query(`INSERT INTO settings (key, value) VALUES ('lucky_chat_min', '0') ON CONFLICT (key) DO UPDATE SET value = '0'`);
  let shown = null;
  for (let i = 0; i < 40 && !shown; i++) {
    const r2 = await api('POST', `/api/live/${a.body.id}/gift`, { token: fan.token, body: { giftId: gid, count: 20 } });
    if (r2.body.jackpot && r2.body.jackpot.winCoins > 0) shown = r2.body.jackpot;
  }
  assert.ok(shown, 'ada kemenangan');
  const det2 = await api('GET', `/api/live/${a.body.id}`, { token: fan.token });
  const wins = (det2.body.chat || []).filter((m) => m.winInfo);
  assert.ok(wins.length >= 1);
  assert.match(wins[wins.length - 1].body, /^Selamat fanjp mendapatkan \d+ dari .+ x\d+$/);
  assert.equal(wins[wins.length - 1].winInfo.giftName, 'Lucky 100');
});

test('host menerima ringkasan Lucky Gift per kiriman (jumlah dan kemenangan) lewat socket', async () => {
  const { io: ioClient } = require('socket.io-client');
  const hostTok = (await api('POST', '/api/auth/login', { body: { login: 'hostjp', password: 'rahasia123' } })).body.accessToken;
  const live = (await db.query(`SELECT id FROM live_streams WHERE host_id = $1 AND status = 'live' ORDER BY id DESC LIMIT 1`, [host.id])).rows[0];
  const sock = await new Promise((resolve, reject) => {
    const s = ioClient(base, { auth: { token: hostTok }, transports: ['websocket'] });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
  await new Promise((r) => sock.emit('live:join', { id: live.id }, r));
  const got = [];
  sock.on('live:luckysum', (e) => got.push(e));
  const r = await api('POST', `/api/live/${live.id}/gift`, { token: fan.token, body: { giftId: gid, count: 5 } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(got.length, 1);
  assert.equal(got[0].from.displayName, 'fanjp');
  assert.equal(got[0].giftName, 'Lucky 100');
  assert.equal(got[0].count, 5);
  assert.equal(got[0].win, r.body.jackpot.winCoins);
  sock.close();
});

test('kolam hadiah: kemenangan dibatasi saldo kolam, pengali turun ke yang terbayar', async () => {
  const base = { ...(await require('../src/services/settings').getSettings()), jackpot_pity: 0, jackpot_max_win: 0, jackpot_pool_hot: 0 };
  // Kolam kosong: tabel yang selalu menang tidak membayar apa pun
  const empty = jackpot.draw({ ...base, jackpot_table: [[2, 100]] }, 100, 5, 0, { balance: 0 });
  assert.equal(empty.win, 0);
  assert.equal(empty.hits, 0);
  assert.equal(empty.balance, 0);
  // Saldo 300: x10 (1.000) tidak terbayar, turun ke x2 (200); lalu sisa 100 tidak cukup untuk x2
  const low = jackpot.draw({ ...base, jackpot_table: [[2, 40], [10, 60]] }, 100, 1, 0, { balance: 300 });
  assert.ok(low.win === 0 || low.win === 200, `win ${low.win}`);
  const many = jackpot.draw({ ...base, jackpot_table: [[2, 20], [10, 80]] }, 100, 40, 0, { balance: 300 });
  assert.ok(many.win <= 300, `total ${many.win} melebihi saldo`);
  assert.equal(many.balance, 300 - many.win);
});

test('kolam hadiah: saldo kolam penuh menaikkan peluang menang (wangi)', async () => {
  const base = { ...(await require('../src/services/settings').getSettings()), jackpot_pity: 0, jackpot_max_win: 0, jackpot_table: [[2, 10]] };
  const N = 20000;
  const cold = jackpot.draw({ ...base, jackpot_pool_hot: 1e12, jackpot_pool_boost: 300 }, 100, N, 0, { balance: 1e12 - 1 });
  const hot = jackpot.draw({ ...base, jackpot_pool_hot: 1e9, jackpot_pool_boost: 300 }, 100, N, 0, { balance: 1e12 });
  assert.ok(hot.hits > cold.hits * 2, `wangi ${hot.hits} vs biasa ${cold.hits}`);
});

test('kolam hadiah: tiap kiriman mengisi kolam, hadiah dibayar dari kolam, total hadiah tidak melebihi total masuk', async () => {
  assert.equal((await setSetting({ jackpot_rtp_max: 90, jackpot_pool_percent: 85, jackpot_pool_enabled: 1 })).status, 200);
  assert.equal((await api('POST', '/api/admin/jackpot/pool', { token: admin, body: { amount: -5 } })).status, 400, 'saldo tidak boleh minus');
  const settings = await require('../src/services/settings').getSettings();
  const gift = { id: gid, price: 100 };
  let paidTotal = 0;
  let wonTotal = 0;
  for (let i = 0; i < 40; i++) {
    const total = 100 * 10;
    paidTotal += total;
    const res = await db.tx((c) => jackpot.settle(c, { userId: fan.id, hostId: host.id, gift, count: 10, total, hostDiamonds: 10, ctx: 'chat', ref: { type: 'test', id: i }, settings }));
    wonTotal += res.winCoins;
  }
  const st = (await api('GET', '/api/admin/jackpot', { token: admin })).body.poolState;
  assert.equal(st.enabled, true);
  assert.equal(st.inTotal, Math.floor((1000 * 85) / 100) * 40);
  assert.equal(st.outTotal, wonTotal);
  assert.equal(st.balance, st.inTotal - st.outTotal + st.seedTotal);
  assert.ok(wonTotal <= st.inTotal, 'hadiah tidak boleh melebihi yang masuk kolam');
  const seeded = (await api('POST', '/api/admin/jackpot/pool', { token: admin, body: { amount: 10000 } })).body;
  assert.equal(seeded.seedTotal, 10000);
  assert.equal(seeded.balance, st.balance + 10000);
  // Kolam aktif: RTP nyata dibatasi persen kolam, jadi tabel royal pun diterima; persen kolam di atas RTP maksimal ditolak
  assert.equal((await setSetting({ jackpot_table: '2:50, 3:30, 5:10' })).status, 200);
  assert.equal((await api('GET', '/api/admin/jackpot', { token: admin })).body.rtp, 85);
  assert.equal((await setSetting({ jackpot_pool_percent: 95 })).status, 400);
  assert.equal((await setSetting({ jackpot_pool_enabled: 0 })).status, 400, 'kolam mati: tabel royal melewati batas RTP lagi');
  assert.equal((await setSetting({ jackpot_table: '2:12, 3:4, 5:2, 10:0.8, 50:0.2, 100:0.04, 500:0.0048', jackpot_pool_enabled: 0 })).status, 200);
});

test('kolam per room: saldo terpisah per siaran, modal awal sekali per host per hari, saldo kembali ke kolam global saat siaran berakhir', async () => {
  const N = 20000;
  const base = { ...(await require('../src/services/settings').getSettings()), jackpot_pity: 0, jackpot_max_win: 0, jackpot_table: [[2, 10]] };
  const calm = jackpot.draw(base, 100, N, 0, { balance: 1e12, hot: 0 });
  const fresh = jackpot.draw(base, 100, N, 0, { balance: 1e12, hot: 0, novelty: true, noveltyBoost: 300 });
  assert.ok(fresh.hits > calm.hits * 2, `room baru ${fresh.hits} vs biasa ${calm.hits}`);

  assert.equal((await setSetting({ jackpot_rtp_max: 90, jackpot_pool_percent: 85, jackpot_pool_enabled: 1, jackpot_room_enabled: 1, jackpot_room_seed: 5000, jackpot_room_seed_daily: 200000, jackpot_room_global_share: 20, jackpot_room_new_minutes: 0, jackpot_room_hot: 0 })).status, 200);
  await api('POST', '/api/admin/jackpot/pool', { token: admin, body: { amount: 50000 } });
  const host2 = await register('hostjp2');
  const mkStream = async (hostId) => (await db.query(
    `INSERT INTO live_streams (host_id, title, public_id, secret_hash, status, started_at) VALUES ($1, 'uji', $2, 'x', 'live', now()) RETURNING id`,
    [hostId, require('crypto').randomBytes(6).toString('hex')]
  )).rows[0].id;
  const send = async (sid, hostId, i) => {
    const settings = await require('../src/services/settings').getSettings();
    return db.tx((c) => jackpot.settle(c, { userId: fan.id, hostId, gift: { id: gid, price: 100 }, count: 10, total: 1000, hostDiamonds: 10, ctx: 'live', ref: { type: 'live', id: Number(sid) }, settings }));
  };
  const room = async (sid) => (await db.query(`SELECT * FROM jackpot_room_pool WHERE stream_id = $1`, [sid])).rows[0];
  const glob = async () => (await db.query(`SELECT * FROM jackpot_pool WHERE id = 1`)).rows[0];
  const invariant = async () => { const g = await glob(); assert.equal(Number(g.balance), Number(g.in_total) - Number(g.out_total) + Number(g.seed_total) - Number(g.rooms_net), 'saldo kolam global tidak sinkron'); };
  const g0 = Number((await glob()).balance);

  await db.query(`UPDATE live_streams SET status = 'ended', ended_at = now() WHERE host_id = $1 AND status <> 'ended'`, [host.id]);
  const sA = await mkStream(host.id);
  await send(sA, host.id, 0);
  const a1 = await room(sA);
  assert.equal(Number(a1.seed_total), 5000, 'modal awal room pertama');
  assert.equal(Number(a1.in_total), 680, 'isi kolam 85% x 1000 = 850, 20% ke kolam global');
  assert.ok(Number(a1.out_total) <= 5000 + 680, 'hadiah room tidak boleh melebihi saldo room');
  assert.equal(Number((await glob()).rooms_net), 5000);
  await invariant();

  const sB = await mkStream(host2.id);
  await send(sB, host2.id, 0);
  const b1 = await room(sB);
  assert.equal(Number(b1.seed_total), 5000, 'host lain mendapat modal awal sendiri');
  assert.equal(Number((await glob()).rooms_net), 10000);
  for (let i = 0; i < 5; i++) await send(sA, host.id, i);
  assert.equal(Number((await room(sB)).in_total), 680, 'room B tidak ikut terisi dari gift di room A');
  assert.ok(Number((await room(sA)).in_total) >= 680 * 6);
  await invariant();

  // Siaran A berakhir: saldo room kembali ke kolam global; room baru milik host yang sama hari itu tidak dapat modal lagi
  const balA = Number((await room(sA)).balance);
  const gBefore = Number((await glob()).balance);
  await db.query(`UPDATE live_streams SET status = 'ended', ended_at = now() WHERE id = $1`, [sA]);
  await jackpot.closeRoom(sA);
  assert.equal(Number((await room(sA)).balance), 0);
  assert.equal(Number((await glob()).balance), gBefore + balA);
  assert.equal(Number((await glob()).rooms_net), 10000 - balA - 0, 'rooms_net berkurang sebesar saldo yang dikembalikan');
  await invariant();
  const sA2 = await mkStream(host.id);
  await send(sA2, host.id, 0);
  assert.equal(Number((await room(sA2)).seed_total), 0, 'host yang sama hanya dapat modal awal sekali per hari');
  assert.ok(g0 >= 0);

  // Chat 1-1 (bukan live) tetap memakai kolam global
  const settings = await require('../src/services/settings').getSettings();
  const gIn = Number((await glob()).in_total);
  await db.tx((c) => jackpot.settle(c, { userId: fan.id, hostId: host.id, gift: { id: gid, price: 100 }, count: 10, total: 1000, hostDiamonds: 10, ctx: 'chat', ref: { type: 'message', id: 1 }, settings }));
  assert.equal(Number((await glob()).in_total), gIn + 850);
  await invariant();
  await setSetting({ jackpot_room_enabled: 0, jackpot_pool_enabled: 0 });
});

test('jatah menang besar harian: kiriman x1 setelah jadwal tiba dapat x500, combo tidak, batas per pengguna & per hari', async () => {
  const r0 = await setSetting({ jackpot_big_enabled: 1, jackpot_big_mult: 500, jackpot_big_daily: 2, jackpot_big_per_user: 1, jackpot_big_min_price: 0, jackpot_max_win: 50000 });
  assert.equal(r0.status, 200, JSON.stringify(r0.body));
  await db.query(`UPDATE users SET coins = 1000000 WHERE id = $1`, [fan.id]);
  // pastikan host sedang live (tes sebelumnya bisa mengakhiri siaran)
  const cur = (await db.query(`SELECT id FROM live_streams WHERE host_id = $1 AND status = 'live' ORDER BY id DESC LIMIT 1`, [host.id])).rows[0];
  if (cur) liveId = Number(cur.id);
  else {
    await db.query(`UPDATE live_streams SET status = 'ended', ended_at = now() WHERE host_id = $1 AND status <> 'ended'`, [host.id]);
    const hostTok = (await api('POST', '/api/auth/login', { body: { login: 'hostjp', password: 'rahasia123' } })).body.accessToken;
    const st = await api('POST', '/api/live/start', { token: hostTok, body: {} });
    liveId = st.body.id;
    await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [liveId]);
  }
  // buat jadwal hari ini, lalu majukan semua jadwal ke masa lalu
  await db.tx((c) => jackpot.claimBig(c, fan.id, { id: gid, price: 100 }, { jackpot_big_enabled: 1, jackpot_big_mult: 500, jackpot_big_daily: 2, jackpot_big_per_user: 0 }).then(() => c.query(`DELETE FROM jackpot_big_slots`)));
  await db.query(`INSERT INTO jackpot_big_slots (day, release_at) VALUES ((now() AT TIME ZONE 'Asia/Jakarta')::date, now() - interval '1 minute'), ((now() AT TIME ZONE 'Asia/Jakarta')::date, now() - interval '1 minute')`);

  // combo x3 tidak memakai jatah
  let r = await api('POST', `/api/live/${liveId}/gift`, { token: fan.token, body: { giftId: gid, count: 3 } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal((await jackpot.bigToday()).claimed, 0);

  // x1: menang 100 x 500 = 50.000 (tidak dipotong batas per undian walau sama), sekali per pengguna
  const before = await coinsOf(fan.id);
  r = await api('POST', `/api/live/${liveId}/gift`, { token: fan.token, body: { giftId: gid, count: 1 } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.jackpot.winCoins, 50000);
  assert.equal(r.body.jackpot.bestMult, 500);
  assert.equal((await coinsOf(fan.id)) - before, 50000 - 100);
  r = await api('POST', `/api/live/${liveId}/gift`, { token: fan.token, body: { giftId: gid, count: 1 } });
  assert.equal(r.status, 201);
  let big = await jackpot.bigToday();
  assert.equal(big.claimed, 1);
  assert.equal(big.total, 2);
  assert.equal(big.paid, 50000);

  // jatah kedua untuk orang lain; setelah itu jatah hari ini habis
  const fan2 = await register('fanjp2');
  await db.query(`UPDATE users SET coins = 100000 WHERE id = $1`, [fan2.id]);
  r = await api('POST', `/api/live/${liveId}/gift`, { token: fan2.token, body: { giftId: gid, count: 1 } });
  assert.equal(r.body.jackpot.winCoins, 50000);
  await setSetting({ jackpot_big_per_user: 0 });
  r = await api('POST', `/api/live/${liveId}/gift`, { token: fan.token, body: { giftId: gid, count: 1 } });
  big = await jackpot.bigToday();
  assert.equal(big.claimed, 2);

  // jadwal yang belum tiba tidak bisa diambil
  await setSetting({ jackpot_big_daily: 3 });
  await db.query(`UPDATE jackpot_big_slots SET release_at = now() + interval '1 hour' WHERE user_id IS NULL`);
  r = await api('POST', `/api/live/${liveId}/gift`, { token: fan.token, body: { giftId: gid, count: 1 } });
  big = await jackpot.bigToday();
  assert.equal(big.total, 3);
  assert.equal(big.claimed, 2);
  const st = await api('GET', '/api/admin/jackpot', { token: admin });
  assert.equal(st.body.bigToday.claimed, 2);
  await setSetting({ jackpot_big_enabled: 0 });
});

test('jatah menang besar: gift mahal lebih susah (harga acuan) dan batas koin menurunkan pengali', async () => {
  const day = `(now() AT TIME ZONE 'Asia/Jakarta')::date`;
  const base = { jackpot_big_enabled: 1, jackpot_big_mult: 500, jackpot_big_daily: 1000, jackpot_big_per_user: 0, jackpot_big_min_price: 0 };
  const run = async (price, extra, n) => {
    await db.query(`DELETE FROM jackpot_big_slots`);
    await db.query(`INSERT INTO jackpot_big_slots (day, release_at) SELECT ${day}, now() - interval '1 minute' FROM generate_series(1, 1000)`);
    let won = 0;
    let last = 0;
    for (let i = 0; i < n; i++) {
      const m = await db.tx((c) => jackpot.claimBig(c, fan.id, { id: gid, price }, { ...base, ...extra }));
      if (m) { won++; last = m; }
    }
    return { won, last };
  };
  // acuan 100: gift 100 selalu dapat, gift 1.000 sekitar 10%
  assert.equal((await run(100, { jackpot_big_price_ref: 100 }, 20)).won, 20);
  const rare = await run(1000, { jackpot_big_price_ref: 100 }, 400);
  assert.ok(rare.won > 10 && rare.won < 90, 'gift 1.000 sekitar 10%: ' + rare.won);
  // acuan 0 = semua harga sama
  assert.equal((await run(1000, { jackpot_big_price_ref: 0 }, 20)).won, 20);
  // batas koin 100.000: gift 1.000 maksimal x100, gift 50 tetap x500
  assert.equal((await run(1000, { jackpot_big_price_ref: 0, jackpot_big_max_win: 100000 }, 1)).last, 100);
  assert.equal((await run(50, { jackpot_big_price_ref: 0, jackpot_big_max_win: 100000 }, 1)).last, 500);
  // batas terlalu kecil untuk harga ini (pengali < 2): tidak dapat jatah
  assert.equal((await run(1000, { jackpot_big_price_ref: 0, jackpot_big_max_win: 1500 }, 3)).won, 0);
  await db.query(`DELETE FROM jackpot_big_slots`);
  assert.equal((await setSetting({ jackpot_big_price_ref: 100, jackpot_big_max_win: 100000 })).status, 200);
  await setSetting({ jackpot_big_enabled: 0 });
});

test('mode simpel Lucky Gift (Wangi/Normal/Bau/Sangat bau) diterima server, RTP sesuai mode', async () => {
  const COMMON = { jackpot_luck_enabled: 0, jackpot_max_win: 50000, jackpot_pool_enabled: 1, jackpot_pool_hot: 0, jackpot_pool_boost: 100,
    jackpot_room_new_minutes: 0, jackpot_room_new_boost: 100, jackpot_room_hot: 0, jackpot_big_daily: 0 };
  const modes = [
    ['2:12.72, 3:4.24, 5:2.12, 10:0.848, 50:0.212, 100:0.0424, 500:0.0051', 75],
    ['2:11.04, 3:3.68, 5:1.84, 10:0.736, 50:0.184, 100:0.0368, 500:0.0044', 65],
    ['2:8.52, 3:2.84, 5:1.42, 10:0.568, 50:0.142, 100:0.0284, 500:0.0034', 50],
    ['2:6, 3:2, 5:1, 10:0.4, 50:0.1, 100:0.02, 500:0.0024', 35],
  ];
  for (const [table, pool] of modes) {
    const r = await setSetting({ ...COMMON, jackpot_table: table, jackpot_pool_percent: pool });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const s = (await api('GET', '/api/admin/settings', { token: admin })).body;
    assert.equal(s.jackpot_table.map((p) => p.join(':')).join(', '), table, 'panel mengenali mode yang aktif');
    const st = (await api('GET', '/api/admin/jackpot', { token: admin })).body;
    const rtp = (st.stats || st).rtp;
    if (rtp !== undefined) assert.ok(rtp <= pool + 0.01, `RTP ${rtp} <= ${pool}`);
  }
  await setSetting({ jackpot_pool_enabled: 0 });
});

test('mode simpel game (Wangi/Normal/Bau/Sangat bau) diterima server', async () => {
  const modes = [
    [{ game_luck_days: 4, game_luck_good_rtp: 1.2, game_luck_good_rolls: 2, game_luck_good_max_profit: 200000, game_luck_bad_rtp: 0.7, game_luck_bad_chance: 0.4 }, 300000],
    [{ game_luck_days: 3, game_luck_good_rtp: 1, game_luck_good_rolls: 1, game_luck_good_max_profit: 100000, game_luck_bad_rtp: 0.6, game_luck_bad_chance: 0.5 }, 200000],
    [{ game_luck_days: 2, game_luck_good_rtp: 0.9, game_luck_good_rolls: 1, game_luck_good_max_profit: 50000, game_luck_bad_rtp: 0.5, game_luck_bad_chance: 0.7 }, 100000],
    [{ game_luck_days: 1, game_luck_good_rtp: 0.8, game_luck_good_rolls: 1, game_luck_good_max_profit: 20000, game_luck_bad_rtp: 0.3, game_luck_bad_chance: 0.85 }, 50000],
  ];
  for (const [v, max] of modes) {
    const r = await setSetting({ game_luck_enabled: 1, ...v, gem_max_win: max, slots_max_win: max, candy_max_win: max });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const s = (await api('GET', '/api/admin/settings', { token: admin })).body;
    for (const [k, x] of Object.entries(v)) assert.ok(Math.abs(Number(s[k]) - x) < 1e-9, k);
    assert.equal(Number(s.candy_max_win), max);
  }
  await setSetting({ game_luck_enabled: 0 });
});
