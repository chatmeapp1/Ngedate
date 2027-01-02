/**
 * Host Misteri di room live.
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

test('Host Misteri: host disamarkan, gift membuka bertahap, terbuka 100% dengan Pembuka Misteri', async () => {
  const host = await makeHost('hostmis');
  const tok = await login('hostmis');
  const fan = await register('fanmis');
  const fan2 = await register('fanmis2');
  for (const u of [fan, fan2]) await db.query(`UPDATE users SET coins = 1000000 WHERE id = $1`, [u.id]);
  const rose = Number((await db.query(`INSERT INTO gifts (name, price, icon) VALUES ('RoseMis', 4000, '🌹') RETURNING id`)).rows[0].id);

  const a = await api('POST', '/api/live/start', { token: tok, body: { title: 'Room Misteri' } });
  assert.equal(a.status, 201, JSON.stringify(a.body));
  const liveId = a.body.id;
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [liveId]);

  // fan mengikuti host sebelum misteri: di daftar Mengikuti host tampil LIVE
  assert.equal((await api('POST', `/api/users/${host.id}/follow`, { token: fan.token })).status < 300, true);
  assert.equal((await api('GET', '/api/users/following', { token: fan.token })).body.find((x) => x.id === host.id).liveId, liveId);

  // belum ada misteri
  const d0 = (await api('GET', `/api/live/${liveId}`, { token: fan.token })).body;
  assert.equal(d0.mystery, null);
  assert.equal(d0.host.displayName, 'hostmis');

  // aturan: hanya host, target dalam batas (min 10.000)
  assert.equal((await api('POST', `/api/live/${liveId}/mystery`, { token: fan.token, body: { target: 20000 } })).status, 403);
  assert.equal((await api('POST', `/api/live/${liveId}/mystery`, { token: tok, body: { target: 500 } })).body.error.code, 'BAD_TARGET');

  // gift sebelum misteri dimulai tidak dihitung
  await api('POST', `/api/live/${liveId}/gift`, { token: fan.token, body: { giftId: rose, count: 1 } });

  const sFan = await connect(fan.token);
  assert.equal((await join(sFan, liveId)).ok, true);
  const evs = [];
  sFan.on('live:mystery', (e) => evs.push(e));
  const chats = [];
  sFan.on('live:chat', (e) => chats.push(e.message));

  const st = await api('POST', `/api/live/${liveId}/mystery`, { token: tok, body: { target: 20000 } });
  assert.equal(st.status, 200, JSON.stringify(st.body));
  assert.deepEqual({ ...st.body }, { target: 20000, progress: 0, stage: 0, stages: 5, revealed: false });
  assert.equal((await api('POST', `/api/live/${liveId}/mystery`, { token: tok, body: { target: 20000 } })).body.error.code, 'MYSTERY_USED');

  // penonton: nama & foto host disamarkan di detail, daftar live, dan kartu tab Live
  const d1 = (await api('GET', `/api/live/${liveId}`, { token: fan.token })).body;
  assert.equal(d1.host.displayName, 'Host Misteri ❓');
  assert.equal(d1.host.avatarUrl, null);
  assert.equal(d1.mystery.stage, 0);
  assert.equal((await api('GET', `/api/live/${liveId}`, { token: tok })).body.host.displayName, 'hostmis', 'host melihat namanya sendiri');
  const list = (await api('GET', '/api/live', { token: fan.token })).body;
  const row = list.find((x) => x.id === liveId);
  assert.equal(row.host.displayName, 'Host Misteri ❓');
  assert.equal(row.mystery, true);
  const liveTab = (await api('GET', '/api/hosts?tab=live', { token: fan.token })).body;
  const card = liveTab.find((c) => c.id === host.id);
  assert.equal(card.displayName, 'Host Misteri ❓');
  assert.equal(card.username, null);
  assert.equal(card.liveId, liveId);
  const allTab = (await api('GET', '/api/hosts', { token: fan.token })).body;
  const real = allTab.find((c) => c.id === host.id);
  assert.equal(real.displayName, 'Host Misteri ❓', 'di tab lain kartu juga disamarkan');
  assert.equal(real.avatarUrl, null);
  assert.equal(real.liveId, liveId);
  assert.equal((await api('GET', `/api/hosts/${host.id}`, { token: fan.token })).body.liveId, null);
  assert.equal((await api('GET', '/api/users/following', { token: fan.token })).body.find((x) => x.id === host.id).liveId, null, 'pengikut tidak melihat host sedang live');

  // obrolan host tampil sebagai Host Misteri
  await new Promise((r) => setTimeout(r, 1100));
  const hc = await api('POST', `/api/live/${liveId}/chat`, { token: tok, body: { body: 'halo semua' } });
  assert.equal(hc.status, 201, JSON.stringify(hc.body));
  assert.equal(hc.body.message.user.displayName, 'Host Misteri ❓');

  // 2 rose = 8.000 / 20.000 = 40% -> tahap 2
  await api('POST', `/api/live/${liveId}/gift`, { token: fan.token, body: { giftId: rose, count: 2 } });
  const d2 = (await api('GET', `/api/live/${liveId}`, { token: fan.token })).body;
  assert.equal(d2.mystery.progress, 8000);
  assert.equal(d2.mystery.stage, 2);
  assert.equal(d2.mystery.revealed, false);

  // PK ditolak selama misteri
  const other = await makeHost('hostmis2');
  const otok = await login('hostmis2');
  const b = await api('POST', '/api/live/start', { token: otok, body: { title: 'lain' } });
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [b.body.id]);
  await db.query(`UPDATE settings SET value = '1' WHERE key = 'pk_enabled'`).catch(() => {});
  const pkr = await api('POST', '/api/live/pk/invite', { token: otok, body: { hostId: host.id } });
  assert.equal(pkr.body.error.code, 'MYSTERY_BUSY', JSON.stringify(pkr.body));

  // fan2 menyumbang terbesar: 3 rose -> total 20.000 = terbuka
  await api('POST', `/api/live/${liveId}/gift`, { token: fan2.token, body: { giftId: rose, count: 3 } });
  await new Promise((r) => setTimeout(r, 250));
  const d3 = (await api('GET', `/api/live/${liveId}`, { token: fan.token })).body;
  assert.equal(d3.mystery.revealed, true);
  assert.equal(d3.mystery.stage, 5);
  assert.equal(d3.host.displayName, 'hostmis', 'identitas host tampil setelah terbuka');
  const last = evs.at(-1);
  assert.equal(last.revealed, true);
  assert.equal(last.host.displayName, 'hostmis');
  assert.equal(last.top.id, fan2.id, 'Pembuka Misteri = penyumbang terbesar');
  assert.ok(chats.some((m) => m.system && /40%/.test(m.body)), 'baris tahap 40% di obrolan');
  assert.ok(chats.some((m) => m.system && /100%/.test(m.body) && /fanmis2/.test(m.body)));
  assert.equal((await api('GET', '/api/hosts?tab=live', { token: fan.token })).body.find((c) => c.id === host.id).displayName, 'hostmis');
  assert.equal((await api('GET', '/api/users/following', { token: fan.token })).body.find((x) => x.id === host.id).liveId, liveId, 'setelah terbuka tampil LIVE lagi');
  sFan.close();
});

test('Host Misteri: host bisa membuka lebih awal', async () => {
  await makeHost('hostmis3');
  const tok = await login('hostmis3');
  const a = await api('POST', '/api/live/start', { token: tok, body: {} });
  const liveId = a.body.id;
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [liveId]);
  assert.equal((await api('POST', `/api/live/${liveId}/mystery/reveal`, { token: tok })).body.error.code, 'NO_MYSTERY');
  await api('POST', `/api/live/${liveId}/mystery`, { token: tok, body: { target: 10000 } });
  const r = await api('POST', `/api/live/${liveId}/mystery/reveal`, { token: tok });
  assert.equal(r.body.revealed, true);
});
