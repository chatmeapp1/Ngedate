/**
 * Notifikasi ke pengikut saat host mulai live.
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

const live = require('../src/services/live');
const login = async (u) => (await api('POST', '/api/auth/login', { body: { login: u, password: 'rahasia123' } })).body.accessToken;
const notifs = async (userId) => (await db.query(`SELECT type, title, body, data FROM notifications WHERE user_id = $1 AND type = 'live' ORDER BY id`, [userId])).rows;
const startLive = async (hostName, title) => {
  const tok = await login(hostName);
  const a = await api('POST', '/api/live/start', { token: tok, body: { title } });
  assert.equal(a.status, 201, JSON.stringify(a.body));
  const pid = (await db.query(`SELECT public_id FROM live_streams WHERE id = $1`, [a.body.id])).rows[0].public_id;
  return { id: a.body.id, pid, tok };
};
const goLive = async (pid) => {
  await live.syncFromPaths([{ name: `live/${pid}`, ready: true }]);
  await new Promise((r) => setTimeout(r, 250));
};

test('pengikut diberi tahu saat host mulai live; yang memblokir, non-pengikut, dan host sendiri tidak', async () => {
  const host = await makeHost('hostnotif');
  const f1 = await register('follow1');
  const f2 = await register('follow2');
  const blocker = await register('blockerx');
  const stranger = await register('strangerx');
  for (const f of [f1, f2, blocker]) await db.query(`INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2)`, [f.id, host.id]);
  await db.query(`INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2)`, [blocker.id, host.id]);

  const s1 = await startLive('hostnotif', 'Ngobrol santai');
  await goLive(s1.pid);
  for (const f of [f1, f2]) {
    const n = await notifs(f.id);
    assert.equal(n.length, 1);
    assert.match(n[0].title, /hostnotif sedang live/);
    assert.match(n[0].body, /Ngobrol santai/);
    assert.equal(n[0].data.liveId, s1.id);
  }
  assert.equal((await notifs(blocker.id)).length, 0, 'yang memblokir tidak diberi tahu');
  assert.equal((await notifs(stranger.id)).length, 0);
  assert.equal((await notifs(host.id)).length, 0);
  // endpoint notifikasi mengembalikan data (untuk dibuka dari daftar)
  const list = (await api('GET', '/api/notifications', { token: f1.token })).body;
  assert.equal(list[0].type, 'live');
  assert.equal(list[0].data.liveId, s1.id);

  // sekali per siaran: sinkron ulang tidak mengirim lagi
  await goLive(s1.pid);
  assert.equal((await notifs(f1.id)).length, 1);

  // siaran baru dalam jeda 30 menit: tidak ada notifikasi baru
  await api('POST', `/api/live/${s1.id}/end`, { token: s1.tok });
  const s2 = await startLive('hostnotif', 'Live lagi');
  await goLive(s2.pid);
  assert.equal((await notifs(f1.id)).length, 1, 'masih dalam jeda');
  // setelah jeda lewat: diberi tahu lagi
  await api('POST', `/api/live/${s2.id}/end`, { token: s2.tok });
  await db.query(`UPDATE users SET last_live_notify_at = now() - interval '2 hours' WHERE id = $1`, [host.id]);
  const s3 = await startLive('hostnotif', 'Sesi ketiga');
  await goLive(s3.pid);
  assert.equal((await notifs(f1.id)).length, 2);
});

test('dimatikan lewat pengaturan (live_notify_max = 0) dan dibatasi jumlah penerima', async () => {
  const host = await makeHost('hostnotif2');
  const fans = [];
  for (let i = 0; i < 3; i++) {
    const f = await register(`fanq${i}`);
    fans.push(f);
    await db.query(`INSERT INTO follows (follower_id, followee_id, created_at) VALUES ($1, $2, now() - ($3 || ' minutes')::interval)`, [f.id, host.id, String(i)]);
  }
  const put = (k, v) => db.query(`INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [k, JSON.stringify(v)]);
  await put('live_notify_max', 0);
  const s1 = await startLive('hostnotif2', 'a');
  await goLive(s1.pid);
  for (const f of fans) assert.equal((await notifs(f.id)).length, 0);
  await api('POST', `/api/live/${s1.id}/end`, { token: s1.tok });
  await db.query(`UPDATE users SET last_live_notify_at = NULL WHERE id = $1`, [host.id]);
  await put('live_notify_max', 2);
  const s2 = await startLive('hostnotif2', 'b');
  await goLive(s2.pid);
  // dibatasi 2 penerima (pengikut terbaru lebih dulu)
  const got = (await Promise.all(fans.map((f) => notifs(f.id)))).map((n) => n.length);
  assert.equal(got.reduce((a, b) => a + b, 0), 2);
});
