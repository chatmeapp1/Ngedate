/**
 * Room tiket: host mengunci room dengan gift tiket.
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
const login = async (u) => (await api('POST', '/api/auth/login', { body: { login: u, password: 'rahasia123' } })).body.accessToken;
const connect = (token) => new Promise((resolve, reject) => {
  const s = ioClient(base, { auth: { token }, transports: ['websocket'] });
  s.on('connect', () => resolve(s));
  s.on('connect_error', reject);
});
const join = (sock, id) => new Promise((r) => sock.emit('live:join', { id, fresh: true }, r));
const coinsOf = async (id) => Number((await db.query(`SELECT coins FROM users WHERE id = $1`, [id])).rows[0].coins);
const diamondsOf = async (id) => Number((await db.query(`SELECT diamonds FROM users WHERE id = $1`, [id])).rows[0].diamonds);

test('room tiket: host mengunci dengan gift, penonton harus membayar tiket (host 10%), tidak ada refund, siaran berikutnya harus beli lagi', async () => {
  const host = await makeHost('hostticket');
  const tok = await login('hostticket');
  const fan = await register('fanticket');
  const late = await register('lateticket');
  const inside = await register('insideticket');
  for (const u of [fan, late, inside]) await db.query(`UPDATE users SET coins = 50000 WHERE id = $1`, [u.id]);
  const apple = Number((await db.query(`INSERT INTO gifts (name, price, icon) VALUES ('Apple', 2000, '🍎') RETURNING id`)).rows[0].id);
  const lucky = Number((await db.query(`INSERT INTO gifts (name, price, icon, jackpot) VALUES ('LuckyT', 500, '🍀', true) RETURNING id`)).rows[0].id);
  const x2 = Number((await db.query(`INSERT INTO gifts (name, price, icon, host_multiplier) VALUES ('MahkotaT', 3000, '👑', 2) RETURNING id`)).rows[0].id);
  const cheap = Number((await db.query(`INSERT INTO gifts (name, price, icon) VALUES ('Murah', 10, '🍬') RETURNING id`)).rows[0].id);

  const a = await api('POST', '/api/live/start', { token: tok, body: { title: 'Room VIP' } });
  assert.equal(a.status, 201, JSON.stringify(a.body));
  const liveId = a.body.id;
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [liveId]);

  // penonton yang sedang di dalam saat room dikunci akan dikeluarkan
  const sIn = await connect(inside.token);
  assert.equal((await join(sIn, liveId)).ok, true);
  const kicked = [];
  sIn.on('live:locked', (e) => kicked.push(e));
  assert.equal((await api('GET', `/api/live/${liveId}`, { token: tok })).body.viewers, 1);

  // aturan gift tiket
  assert.equal((await api('PUT', `/api/live/${liveId}/ticket`, { token: tok, body: { giftId: lucky } })).status, 400, 'Lucky tidak boleh');
  assert.equal((await api('PUT', `/api/live/${liveId}/ticket`, { token: tok, body: { giftId: x2 } })).status, 400, 'x2 tidak boleh');
  assert.equal((await api('PUT', `/api/live/${liveId}/ticket`, { token: tok, body: { giftId: cheap } })).status, 400, 'di bawah harga minimal');
  assert.equal((await api('PUT', `/api/live/${liveId}/ticket`, { token: fan.token, body: { giftId: apple } })).status, 404, 'bukan host');
  const lock = await api('PUT', `/api/live/${liveId}/ticket`, { token: tok, body: { giftId: apple } });
  assert.equal(lock.status, 200, JSON.stringify(lock.body));
  assert.equal(lock.body.ticket.price, 2000);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(kicked.length, 1, 'penonton di dalam dikeluarkan dan diberi tahu');
  assert.equal(kicked[0].id, liveId);
  assert.equal((await api('GET', `/api/live/${liveId}`, { token: tok })).body.viewers, 0, 'hitungan penonton dikosongkan');
  assert.equal((await api('GET', `/api/live/${liveId}`, { token: inside.token })).body.locked, true);
  const re = await join(sIn, liveId);
  assert.equal(re.preview, true, 'tanpa tiket hanya pratinjau');
  assert.equal((await api('GET', `/api/live/${liveId}`, { token: tok })).body.viewers, 0, 'pratinjau tidak dihitung sebagai penonton');

  // tanda kunci di daftar live dan kartu host
  const list = (await api('GET', '/api/live', { token: fan.token })).body;
  assert.equal(list[0].ticket.price, 2000);
  assert.equal((await api('GET', `/api/hosts/${host.id}`, { token: fan.token })).body.liveTicket, 2000);

  // belum bayar: pratinjau (video buram di app, obrolan & penonton terlihat); tidak bisa chat atau kirim gift lain
  const d1 = (await api('GET', `/api/live/${liveId}`, { token: fan.token })).body;
  assert.equal(d1.locked, true);
  assert.equal(d1.ticket.name, 'Apple');
  assert.ok(Array.isArray(d1.chat));
  const sFan = await connect(fan.token);
  const pv = await join(sFan, liveId);
  assert.equal(pv.preview, true, 'belum bayar hanya pratinjau');
  assert.equal((await api('GET', `/api/live/${liveId}/viewers`, { token: fan.token })).status, 200, 'daftar penonton terlihat');
  assert.equal((await api('POST', `/api/live/${liveId}/chat`, { token: fan.token, body: { body: 'halo' } })).status, 403);
  const other = await api('POST', `/api/live/${liveId}/gift`, { token: fan.token, body: { giftId: cheap, count: 1 } });
  assert.equal(other.status, 403);
  assert.equal(other.body.error.code, 'TICKET_REQUIRED');
  // Lucky Box tidak bisa dipakai sebagai tiket murah, walaupun gift tiket ikut diundi
  await db.query(`UPDATE gifts SET lucky_weight = CASE WHEN id = $1 THEN 100 ELSE 0 END`, [apple]);
  const cLucky = await coinsOf(fan.id);
  const lb = await api('POST', `/api/live/${liveId}/lucky`, { token: fan.token, body: { count: 1 } });
  assert.equal(lb.status, 403, JSON.stringify(lb.body));
  assert.equal(lb.body.error.code, 'TICKET_REQUIRED');
  assert.equal(await coinsOf(fan.id), cLucky, 'koin tidak terpotong');
  await db.query(`UPDATE gifts SET lucky_weight = 0`);

  // beli tiket: koin 2.000 dipotong, host dapat 10% (200 diamond), langsung boleh masuk
  const cBefore = await coinsOf(fan.id);
  const hBefore = await diamondsOf(host.id);
  const buy = await api('POST', `/api/live/${liveId}/ticket`, { token: fan.token });
  assert.equal(buy.status, 201, JSON.stringify(buy.body));
  assert.equal(cBefore - (await coinsOf(fan.id)), 2000);
  assert.equal((await diamondsOf(host.id)) - hBefore, 200);
  assert.equal((await api('GET', `/api/live/${liveId}`, { token: fan.token })).body.locked, false);
  assert.equal((await join(sFan, liveId)).ok, true, 'setelah bayar boleh masuk room');
  assert.equal((await api('POST', `/api/live/${liveId}/chat`, { token: fan.token, body: { body: 'halo' } })).status, 201);
  // tercatat sebagai gift di siaran (riwayat/peringkat)
  const lg = (await db.query(`SELECT coins, host_diamonds, gift_id FROM live_gift_log WHERE stream_id = $1 AND user_id = $2`, [liveId, fan.id])).rows[0];
  assert.equal(Number(lg.coins), 2000);
  assert.equal(Number(lg.gift_id), apple);
  // tiket tidak dibeli dua kali: kirim gift tiket lagi dihitung gift biasa (pengguna sudah punya tiket) -> detail tetap terbuka
  assert.equal((await db.query(`SELECT COUNT(*)::int AS n FROM live_tickets WHERE stream_id = $1`, [liveId])).rows[0].n, 1);

  // saldo kurang: ditolak dan tidak masuk
  await db.query(`UPDATE users SET coins = 100 WHERE id = $1`, [late.id]);
  assert.equal((await api('POST', `/api/live/${liveId}/ticket`, { token: late.token })).status, 402);
  assert.equal((await api('GET', `/api/live/${liveId}`, { token: late.token })).body.locked, true);

  // admin melihat room terkunci, tiket terjual, dan total koin tiket
  const adminTok = (await api('POST', '/api/auth/login', { body: { login: 'admin', password: 'admin123' } })).body.accessToken;
  const al = (await api('GET', '/api/admin/live', { token: adminTok })).body.find((x) => x.id === liveId);
  assert.equal(al.ticket.name, 'Apple');
  assert.equal(al.ticket.price, 2000);
  assert.equal(al.ticketsSold, 1);
  assert.equal(al.ticketsCoins, 2000);
  // admin dapat membuka kunci; setelah itu tidak ada kunci lagi
  assert.equal((await api('POST', `/api/admin/live/${liveId}/unlock`, { token: adminTok })).status, 200);
  assert.equal((await api('POST', `/api/admin/live/${liveId}/unlock`, { token: adminTok })).status, 404);
  assert.equal((await api('GET', `/api/live/${liveId}`, { token: late.token })).body.locked, false);
  // kunci lagi untuk melanjutkan pemeriksaan di bawah
  await api('PUT', `/api/live/${liveId}/ticket`, { token: tok, body: { giftId: apple } });
  assert.equal((await api('GET', `/api/live/${liveId}`, { token: late.token })).body.locked, true);

  // host tidak perlu tiket; buka kunci: semua boleh masuk
  assert.equal((await api('GET', `/api/live/${liveId}`, { token: tok })).body.ticket.giftId, apple);
  assert.equal((await api('PUT', `/api/live/${liveId}/ticket`, { token: tok, body: { giftId: null } })).status, 200);
  assert.equal((await api('GET', `/api/live/${liveId}`, { token: late.token })).body.locked, false);
  // room yang tidak dikunci: beli tiket ditolak
  assert.equal((await api('POST', `/api/live/${liveId}/ticket`, { token: fan.token })).status, 400);

  // siaran berikutnya: kunci lagi, tiket lama tidak berlaku (tidak ada refund untuk siaran yang berakhir)
  await api('POST', `/api/live/${liveId}/end`, { token: tok });
  const b = await api('POST', '/api/live/start', { token: tok, body: {} });
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [b.body.id]);
  await api('PUT', `/api/live/${b.body.id}/ticket`, { token: tok, body: { giftId: apple } });
  assert.equal((await api('GET', `/api/live/${b.body.id}`, { token: fan.token })).body.locked, true);
  sIn.close();
  sFan.close();
});

test('ticket-options: hanya gift sesuai rentang harga; min > max ditolak admin', async () => {
  const host = await makeHost('hostopts');
  const tok = await login('hostopts');
  const bad = await A('PATCH', '/api/admin/settings', { ticket_min_price: 500, ticket_max_price: 100 });
  assert.equal(bad.status, 400);
  await A('PATCH', '/api/admin/settings', { ticket_min_price: 100, ticket_max_price: 1000 });
  const r = await api('GET', '/api/live/ticket-options', { token: tok });
  assert.equal(r.status, 200);
  assert.equal(r.body.min, 100);
  assert.equal(r.body.max, 1000);
  assert.ok(r.body.gifts.every((g) => g.price >= 100 && g.price <= 1000 && !g.jackpot && g.vipMin === 0 && g.hostMultiplier <= 1));
  const fan = await register('fanopts');
  assert.equal((await api('GET', '/api/live/ticket-options', { token: fan.token })).status, 403);
  void host;
});
