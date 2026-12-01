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

const A = (method, p, body) => api(method, p, { token: admin, body });
const login = async (u) => (await api('POST', '/api/auth/login', { body: { login: u, password: 'rahasia123' } })).body.accessToken;

test('battle PK: undang, terima, skor dari gift, batas harian, hasil, siaran berakhir', async () => {
  const { io: ioClient } = require('socket.io-client');
  const h1 = await makeHost('pkhost1');
  const h2 = await makeHost('pkhost2');
  const h3 = await makeHost('pkhost3');
  const fan = await register('pkfan');
  const fan2 = await register('pkfan2');
  await db.query(`UPDATE users SET coins = 100000 WHERE id IN ($1, $2)`, [fan.id, fan2.id]);
  const { rows: gs } = await db.query(`INSERT INTO gifts (name, price, icon) VALUES ('Mawar', 1000, '🌹') RETURNING id`);
  const gift = gs[0].id;
  const s1 = (await api('POST', '/api/live/start', { token: h1.token, body: {} })).body.id;
  const s2 = (await api('POST', '/api/live/start', { token: h2.token, body: {} })).body.id;
  // h3 belum live
  assert.equal((await api('POST', '/api/live/pk/invite', { token: h1.token, body: { hostId: h2.id } })).status, 409); // belum live
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id IN ($1, $2)`, [s1, s2]);
  assert.equal((await api('POST', '/api/live/pk/invite', { token: h1.token, body: { hostId: h3.id } })).status, 409);
  assert.equal((await api('POST', '/api/live/pk/invite', { token: fan.token, body: { hostId: h2.id } })).status, 403);

  const cand = await api('GET', '/api/live/pk/candidates', { token: h1.token });
  assert.deepEqual(cand.body.items.map((c) => c.hostId), [h2.id]);

  const inv = await api('POST', '/api/live/pk/invite', { token: h1.token, body: { hostId: h2.id } });
  assert.equal(inv.status, 201);
  // undangan terlihat di /mine kedua host; tidak bisa ganda
  assert.equal((await api('GET', '/api/live/mine', { token: h2.token })).body.current.pkInvites.incoming.id, inv.body.id);
  assert.equal((await api('GET', '/api/live/mine', { token: h1.token })).body.current.pkInvites.outgoing.id, inv.body.id);
  assert.equal((await api('POST', '/api/live/pk/invite', { token: h1.token, body: { hostId: h2.id } })).status, 409);
  // hanya yang diundang boleh menjawab
  assert.equal((await api('POST', `/api/live/pk/${inv.body.id}/respond`, { token: h1.token, body: { accept: true } })).status, 404);

  // tolak lalu undang lagi
  assert.equal((await api('POST', `/api/live/pk/${inv.body.id}/respond`, { token: h2.token, body: { accept: false } })).status, 200);
  const inv2 = await api('POST', '/api/live/pk/invite', { token: h1.token, body: { hostId: h2.id } });
  assert.equal((await api('POST', `/api/live/pk/${inv2.body.id}/cancel`, { token: h1.token })).status, 200);
  const inv3 = await api('POST', '/api/live/pk/invite', { token: h1.token, body: { hostId: h2.id } });

  // gift sebelum PK tidak dihitung
  await api('POST', `/api/live/${s1}/gift`, { token: fan.token, body: { giftId: gift } });

  const sock = await new Promise((resolve, reject) => {
    const s = ioClient(base, { auth: { token: h1.token }, transports: ['websocket'] });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
  await new Promise((r) => sock.emit('live:join', { id: s1 }, r));
  const states = [];
  sock.on('live:pk', (e) => states.push(e.pk));

  assert.equal((await api('POST', `/api/live/pk/${inv3.body.id}/respond`, { token: h2.token, body: { accept: true } })).status, 200);

  // detail room: PK aktif dengan token channel lawan (untuk penonton dan host)
  const d = await api('GET', `/api/live/${s1}`, { token: fan.token });
  assert.equal(d.body.pk.status, 'active');
  assert.equal(d.body.pk.left.hostId, h1.id);
  assert.equal(d.body.pk.right.hostId, h2.id);
  assert.equal(d.body.pk.left.score, 0);
  assert.ok(d.body.pk.right.agora && d.body.pk.right.agora.channel);
  assert.notEqual(d.body.pk.right.agora.channel, d.body.agora && d.body.agora.channel);
  // dari sisi lawan, posisinya terbalik
  const d2 = await api('GET', `/api/live/${s2}`, { token: fan2.token });
  assert.equal(d2.body.pk.left.hostId, h2.id);

  // skor: gift ke h1 dan h2
  assert.equal((await api('POST', `/api/live/${s1}/gift`, { token: fan.token, body: { giftId: gift, count: 2 } })).status, 201);
  assert.equal((await api('POST', `/api/live/${s2}/gift`, { token: fan2.token, body: { giftId: gift } })).status, 201);
  await new Promise((r) => setTimeout(r, 300));
  const d3 = await api('GET', `/api/live/${s1}`, { token: fan.token });
  assert.equal(d3.body.pk.left.score, 2000);
  assert.equal(d3.body.pk.right.score, 1000);
  assert.equal(d3.body.pk.left.top[0].coins, 2000);
  assert.ok(states.some((p) => p.left.score === 2000));

  // batas harian PK per pengguna
  await A('PATCH', '/api/admin/settings', { pk_user_daily_limit: 2500 });
  assert.equal((await api('POST', `/api/live/${s1}/gift`, { token: fan.token, body: { giftId: gift } })).status, 429);
  await A('PATCH', '/api/admin/settings', { pk_user_daily_limit: 0 });

  // waktu habis -> pemenang h1
  await db.query(`UPDATE live_pk SET ends_at = now() - interval '1 second' WHERE id = $1`, [inv3.body.id]);
  await require('../src/services/pk').tick();
  const fin = await api('GET', `/api/live/${s1}`, { token: fan.token });
  assert.equal(fin.body.pk, null); // sudah selesai: tidak lagi ada PK aktif
  const row = await db.query(`SELECT status, winner FROM live_pk WHERE id = $1`, [inv3.body.id]);
  assert.equal(row.rows[0].status, 'ended');
  assert.equal(row.rows[0].winner, 'a');
  assert.ok(states.some((p) => p.status === 'ended' && p.result === 'win' && p.rewardHours === 24));
  // pemenang mendapat bingkai Juara PK (model 3) 24 jam; yang kalah tidak
  const fr = async (id) => (await db.query(`SELECT checkin_frame, checkin_frame_until > now() AS on FROM users WHERE id = $1`, [id])).rows[0];
  assert.deepEqual(await fr(h1.id), { checkin_frame: 3, on: true });
  assert.equal((await fr(h2.id)).on, null);
  const hc = await api('GET', `/api/hosts/${h1.id}`, { token: fan.token });
  assert.equal(hc.body.checkinFrame, 3);

  sock.close();

  // gift sesudah PK tidak menambah skor; PK baru berakhir saat siaran berakhir
  const inv4 = await api('POST', '/api/live/pk/invite', { token: h2.token, body: { hostId: h1.id } });
  await api('POST', `/api/live/pk/${inv4.body.id}/respond`, { token: h1.token, body: { accept: true } });
  assert.equal((await api('POST', `/api/live/${s1}/end`, { token: h1.token })).status, 200);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal((await db.query(`SELECT status FROM live_pk WHERE id = $1`, [inv4.body.id])).rows[0].status, 'ended');

  // undangan kedaluwarsa & fitur dimatikan
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [s1]);
  await A('PATCH', '/api/admin/settings', { pk_enabled: false });
  assert.equal((await api('POST', '/api/live/pk/invite', { token: h2.token, body: { hostId: h1.id } })).status, 400);
  await A('PATCH', '/api/admin/settings', { pk_enabled: true });
  const inv5 = await api('POST', '/api/live/pk/invite', { token: h2.token, body: { hostId: h1.id } });
  await db.query(`UPDATE live_pk SET invite_until = now() - interval '1 second' WHERE id = $1`, [inv5.body.id]);
  await require('../src/services/pk').tick();
  assert.equal((await db.query(`SELECT status FROM live_pk WHERE id = $1`, [inv5.body.id])).rows[0].status, 'expired');
  assert.equal((await api('POST', `/api/live/pk/${inv5.body.id}/respond`, { token: h1.token, body: { accept: true } })).status, 409);
});
