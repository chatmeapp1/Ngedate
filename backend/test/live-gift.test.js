/**
 * Gift di live.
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
const live = require('../src/services/live');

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

test('gift di live: koin penonton dipotong, diamond host naik, animasi ke seisi room, saldo kurang ditolak', async () => {
  const { io: ioClient } = require('socket.io-client');
  const host = await makeHost('hostgift');
  const fan = await register('fan_gift');
  const { rows: gs } = await db.query(`INSERT INTO gifts (name, price, icon) VALUES ('Mawar', 1000, '🌹') RETURNING id, price, host_multiplier`);
  const gift = gs[0];
  const share = Number((await api('GET', '/api/admin/settings', { token: admin })).body.gift_host_share ?? 0.1);
  const a = await api('POST', '/api/live/start', { token: host.token, body: {} });

  // belum live
  assert.equal((await api('POST', `/api/live/${a.body.id}/gift`, { token: fan.token, body: { giftId: gift.id } })).status, 409);
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [a.body.id]);

  // saldo kurang
  const poor = await api('POST', `/api/live/${a.body.id}/gift`, { token: fan.token, body: { giftId: gift.id } });
  assert.equal(poor.status, 402);
  // host tidak bisa mengirim ke siarannya sendiri
  assert.equal((await api('POST', `/api/live/${a.body.id}/gift`, { token: host.token, body: { giftId: gift.id } })).status, 403);

  await db.query(`UPDATE users SET coins = 100000 WHERE id = $1`, [fan.id]);
  const sock = await new Promise((resolve, reject) => {
    const s = ioClient(base, { auth: { token: host.token }, transports: ['websocket'] });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
  await new Promise((r) => sock.emit('live:join', { id: a.body.id }, r));
  const events = [];
  sock.on('live:gift', (e) => events.push(e));
  const chats = [];
  sock.on('live:chat', (e) => chats.push(e.message));

  const r = await api('POST', `/api/live/${a.body.id}/gift`, { token: fan.token, body: { giftId: gift.id, count: 3 } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const total = Number(gift.price) * 3;
  // fan ikut masuk room agar muncul di daftar penonton
  const sf = await new Promise((resolve, reject) => {
    const s = ioClient(base, { auth: { token: fan.token }, transports: ['websocket'] });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
  await new Promise((r2) => sf.emit('live:join', { id: a.body.id, fresh: true }, r2));
  assert.equal(r.body.coins, 100000 - total);
  const expectHost = Math.min(total, Math.floor(total * share * (Number(gift.host_multiplier) || 1)));
  assert.equal(r.body.hostIncome, expectHost);
  const { rows: hu } = await db.query(`SELECT diamonds FROM users WHERE id = $1`, [host.id]);
  assert.equal(Number(hu[0].diamonds), expectHost);
  const { rows: led } = await db.query(`SELECT reason, ref_type FROM ledger WHERE ref_type = 'live' AND ref_id = $1 ORDER BY id`, [a.body.id]);
  assert.ok(led.some((x) => x.reason === 'gift_send') && led.some((x) => x.reason === 'gift_income'));
  const { rows: ls } = await db.query(`SELECT gift_coins, gift_diamonds FROM live_streams WHERE id = $1`, [a.body.id]);
  assert.equal(Number(ls[0].gift_coins), total);
  assert.equal(Number(ls[0].gift_diamonds), expectHost);

  await new Promise((r2) => setTimeout(r2, 150));
  assert.equal(events.length, 1);
  assert.equal(events[0].count, 3);
  assert.equal(events[0].gift.id, Number(gift.id));
  assert.equal(events[0].from.id, fan.id);
  assert.ok(chats.some((m) => m.gift && /mengirim/.test(m.body)));
  // siaran langsung ke room tidak membocorkan diamond host; riwayat: host melihat nilainya, penonton tidak
  assert.equal(chats.find((m) => m.gift).giftInfo.hostIncome, undefined);
  assert.equal(chats.find((m) => m.gift).giftInfo.count, 3);
  const asHost = (await api('GET', `/api/live/${a.body.id}`, { token: host.token })).body.chat.find((m) => m.gift);
  assert.equal(asHost.giftInfo.hostIncome, expectHost);
  const asFan = (await api('GET', `/api/live/${a.body.id}`, { token: fan.token })).body.chat.find((m) => m.gift);
  assert.equal(asFan.giftInfo.hostIncome, undefined);
  assert.equal(asFan.giftInfo.name, 'Mawar');

  // daftar penonton: level, VIP, kontribusi (host: diamond asli 10%, penonton: koin penuh), urut terbesar
  const vlHost = (await api('GET', `/api/live/${a.body.id}/viewers`, { token: host.token })).body;
  assert.equal(vlHost.unit, 'diamond');
  assert.equal(vlHost.viewers[0].id, fan.id);
  assert.equal(vlHost.viewers[0].contribution, expectHost);
  assert.equal(typeof vlHost.viewers[0].level, 'number');
  assert.equal(typeof vlHost.viewers[0].vip, 'number');
  const vlFan = (await api('GET', `/api/live/${a.body.id}/viewers`, { token: fan.token })).body;
  assert.equal(vlFan.unit, 'coin');
  assert.equal(vlFan.viewers[0].contribution, total);
  sf.close();

  // gift dari live ikut masuk dinding hadiah di profil host (jumlah gift + pengirim terbesar)
  const wall = await api('GET', `/api/hosts/${host.id}/gifts`, { token: fan.token });
  assert.equal(wall.status, 200, JSON.stringify(wall.body));
  const onWall = wall.body.gifts.find((x) => x.id === Number(gift.id));
  assert.ok(onWall, 'gift live ada di dinding hadiah');
  assert.equal(onWall.count, 3);
  assert.equal(wall.body.topSenders[0].user.id, fan.id);
  assert.equal(wall.body.topSenders[0].total, total);

  // jumlah tidak sah
  assert.equal((await api('POST', `/api/live/${a.body.id}/gift`, { token: fan.token, body: { giftId: gift.id, count: 0 } })).status, 400);
  sock.close();
  await live.endByHost(host.id, a.body.id);
});

test('masuk room: seisi room diberi tahu (nama + tingkat VIP), keluar lalu masuk lagi selalu diumumkan, sambung ulang otomatis tidak', async () => {
  const { io: ioClient } = require('socket.io-client');
  const host = await makeHost('hostjoin');
  const vipUser = await register('vip_join');
  const plain = await register('plain_join');
  const th = (await db.query(`SELECT 1`)) && (await require('../src/services/settings').getSettings(db)).vip_thresholds;
  await db.query(`UPDATE users SET topup_total = $2 WHERE id = $1`, [vipUser.id, th[2]]); // VIP 3
  const a = await api('POST', '/api/live/start', { token: host.token, body: {} });
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [a.body.id]);
  const connect = (token) => new Promise((resolve, reject) => {
    const s = ioClient(base, { auth: { token }, transports: ['websocket'] });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
  const join = (s, fresh = true) => new Promise((r) => s.emit('live:join', { id: a.body.id, fresh }, r));
  const sh = await connect(host.token);
  const seen = [];
  sh.on('live:joined', (e) => seen.push(e));
  await join(sh); // host sendiri tidak diumumkan
  const sv = await connect(vipUser.token);
  await join(sv);
  const sp = await connect(plain.token);
  await join(sp);
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(seen.length, 2);
  assert.equal(seen[0].user.id, vipUser.id);
  assert.equal(seen[0].user.vip, 3);
  assert.equal(seen[1].user.vip, 0);
  // sambung ulang otomatis (tanpa fresh) tidak diumumkan; join yang sama dua kali pada koneksi yang sama juga tidak
  await join(sv, false);
  await join(sv, true);
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(seen.length, 2);
  // keluar lalu masuk lagi ke room yang sama: selalu diumumkan lagi
  sv.emit('live:leave', { id: a.body.id });
  await new Promise((r) => setTimeout(r, 100));
  await join(sv, true);
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(seen.length, 3);
  assert.equal(seen[2].user.vip, 3);
  // layar yang tersambung ulang bisa mengambil yang baru bergabung dari detail siaran
  const d = (await api('GET', `/api/live/${a.body.id}`, { token: host.token })).body;
  assert.equal(d.joins.length, 3);
  [sh, sv, sp].forEach((s) => s.close());
  await live.endByHost(host.id, a.body.id);
});

test('ringkasan siaran berakhir: hanya host pemilik, durasi, pendapatan gift, penonton unik, pengirim gift, pengikut baru', async () => {
  const { io: ioClient } = require('socket.io-client');
  const host = await makeHost('hostsum');
  const fan = await register('fan_sum');
  const other = await register('other_sum');
  const gift = (await db.query(`INSERT INTO gifts (name, price, icon) VALUES ('Kopi', 2000, '☕') RETURNING id, price`)).rows[0];
  await db.query(`UPDATE users SET coins = 50000 WHERE id = $1`, [fan.id]);
  const a = await api('POST', '/api/live/start', { token: host.token, body: { title: 'Ringkasan' } });
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() - interval '20 minutes' WHERE id = $1`, [a.body.id]);
  // belum berakhir: ditolak
  assert.equal((await api('GET', `/api/live/${a.body.id}/summary`, { token: host.token })).status, 409);
  const connect = (token) => new Promise((resolve, reject) => {
    const s = ioClient(base, { auth: { token }, transports: ['websocket'] });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
  const join = (s) => new Promise((r) => s.emit('live:join', { id: a.body.id, fresh: true }, r));
  const sf = await connect(fan.token);
  const so = await connect(other.token);
  await join(sf);
  await join(so);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal((await api('POST', `/api/live/${a.body.id}/gift`, { token: fan.token, body: { giftId: gift.id, count: 2 } })).status, 201);
  await db.query(`INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2)`, [fan.id, host.id]);
  sf.close();
  so.close();
  await live.endByHost(host.id, a.body.id);
  const r = await api('GET', `/api/live/${a.body.id}/summary`, { token: host.token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.durationSeconds >= 1190 && r.body.durationSeconds <= 1230, String(r.body.durationSeconds));
  assert.equal(r.body.viewers, 2);
  assert.equal(r.body.gifters, 1);
  assert.equal(r.body.newFollowers, 1);
  assert.ok(r.body.giftDiamonds > 0);
  assert.equal(r.body.host.id, host.id);
  // bukan host pemilik / bukan host
  assert.equal((await api('GET', `/api/live/${a.body.id}/summary`, { token: fan.token })).status, 403);
});

test('profil mini penonton: hanya yang ada di room, data terbatas, kontribusi sesuai peminta', async () => {
  const { io: ioClient } = require('socket.io-client');
  const host = await makeHost('hostmini');
  const fan = await register('fan_mini');
  const outsider = await register('outsider_mini');
  const gift = (await db.query(`INSERT INTO gifts (name, price, icon) VALUES ('Teh', 1000, '🍵') RETURNING id`)).rows[0];
  await db.query(`UPDATE users SET coins = 9000, bio = 'Halo semua', country_code = 'ID' WHERE id = $1`, [fan.id]);
  const a = await api('POST', '/api/live/start', { token: host.token, body: {} });
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [a.body.id]);
  const sock = await new Promise((resolve, reject) => {
    const s = ioClient(base, { auth: { token: fan.token }, transports: ['websocket'] });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
  await new Promise((r) => sock.emit('live:join', { id: a.body.id, fresh: true }, r));
  await api('POST', `/api/live/${a.body.id}/gift`, { token: fan.token, body: { giftId: gift.id, count: 3 } });
  const asHost = await api('GET', `/api/live/${a.body.id}/viewers/${fan.id}`, { token: host.token });
  assert.equal(asHost.status, 200, JSON.stringify(asHost.body));
  assert.equal(asHost.body.displayName, 'fan_mini');
  assert.equal(asHost.body.bio, 'Halo semua');
  assert.equal(asHost.body.countryCode, 'ID');
  assert.equal(asHost.body.unit, 'diamond');
  assert.ok(asHost.body.contribution > 0 && asHost.body.contribution <= 300);
  assert.equal(typeof asHost.body.level, 'number');
  assert.equal(asHost.body.email, undefined, 'tidak membocorkan data pribadi');
  const asFan = await api('GET', `/api/live/${a.body.id}/viewers/${fan.id}`, { token: fan.token });
  assert.equal(asFan.body.unit, 'coin');
  assert.equal(asFan.body.contribution, 3000);
  // yang tidak berada di room tidak bisa dilihat
  assert.equal((await api('GET', `/api/live/${a.body.id}/viewers/${outsider.id}`, { token: host.token })).status, 404);
  sock.close();
  await live.endByHost(host.id, a.body.id);
});
