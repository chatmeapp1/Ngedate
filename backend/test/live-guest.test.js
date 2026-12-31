/**
 * Kursi tamu suara di live LiveKit: minta naik, terima/tolak, izin mikrofon di server LiveKit, bisukan, turunkan.
 * PERINGATAN: database di DATABASE_URL akan DIKOSONGKAN.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const jwt = require('jsonwebtoken');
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



test('kursi tamu suara: minta, terima, izin mikrofon, bisukan, turunkan, tamu turun sendiri', async () => {
  const config = require('../src/config');
  const keys = ['liveProvider', 'livekitUrl', 'livekitApiUrl', 'livekitApiKey', 'livekitApiSecret'];
  const prev = keys.map((k) => config[k]);
  const calls = [];
  const fake = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      calls.push({ url: req.url, body: JSON.parse(b || '{}') });
      res.setHeader('content-type', 'application/json');
      res.end('{}');
    });
  });
  await new Promise((r) => fake.listen(0, r));
  Object.assign(config, { liveProvider: 'livekit', livekitUrl: 'wss://live.example.test', livekitApiUrl: `http://127.0.0.1:${fake.address().port}`, livekitApiKey: 'APIuji123', livekitApiSecret: 'rahasia-livekit-uji-yang-cukup-panjang-123' });
  const verify = (t) => jwt.verify(t, config.livekitApiSecret, { algorithms: ['HS256'] });
  const perms = () => calls.filter((c) => c.url.endsWith('/UpdateParticipant'));
  try {
    const host = await makeHost('hostkursi');
    const a = await register('tamua');
    const b = await register('tamub');
    const st = await api('POST', '/api/live/start', { token: host.token, body: {} });
    assert.equal(st.status, 201, JSON.stringify(st.body));
    const id = st.body.id;
    // belum live: ditolak
    assert.equal((await api('POST', `/api/live/${id}/guest/request`, { token: a.token })).status, 409);
    await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [id]);
    // host tidak bisa minta naik
    assert.equal((await api('POST', `/api/live/${id}/guest/request`, { token: host.token })).status, 400);
    assert.equal((await api('POST', `/api/live/${id}/guest/request`, { token: a.token })).status, 201);
    assert.equal((await api('POST', `/api/live/${id}/guest/request`, { token: a.token })).status, 201, 'minta dua kali tidak dobel');
    assert.equal((await api('POST', `/api/live/${id}/guest/request`, { token: b.token })).status, 201);
    // penonton tidak bisa melihat daftar / menerima
    assert.equal((await api('GET', `/api/live/${id}/guest/requests`, { token: a.token })).status, 403);
    assert.equal((await api('POST', `/api/live/${id}/guest/accept`, { token: b.token, body: { userId: a.id } })).status, 403);
    let list = (await api('GET', `/api/live/${id}/guest/requests`, { token: host.token })).body;
    assert.deepEqual(list.items.map((x) => x.id), [Number(a.id), Number(b.id)]);
    assert.equal(list.guest, null);

    // terima A: kursi terisi, izin mikrofon diberikan di LiveKit, token detail A boleh kirim mikrofon saja
    const acc = await api('POST', `/api/live/${id}/guest/accept`, { token: host.token, body: { userId: a.id } });
    assert.equal(acc.status, 200, JSON.stringify(acc.body));
    assert.equal(acc.body.guest.id, Number(a.id));
    assert.equal(acc.body.guest.muted, false);
    for (let i = 0; i < 50 && !perms().length; i++) await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(perms()[0].body, { room: st.body.publicId, identity: String(a.id), permission: { canSubscribe: true, canPublish: true, canPublishData: false, canPublishSources: ['MICROPHONE'] } });
    const da = (await api('GET', `/api/live/${id}`, { token: a.token })).body;
    assert.equal(da.guest.id, Number(a.id));
    const ta = verify(da.livekit.token).video;
    assert.equal(ta.canPublish, true);
    assert.deepEqual(ta.canPublishSources, ['microphone']);
    const db_ = (await api('GET', `/api/live/${id}`, { token: b.token })).body;
    assert.equal(db_.guest.displayName, 'tamua', 'penonton lain melihat tamu di kursi');
    assert.equal(verify(db_.livekit.token).video.canPublish, false, 'penonton lain tetap tidak bisa kirim suara');

    // kursi penuh: B tidak bisa diterima sebelum A diturunkan
    assert.equal((await api('POST', `/api/live/${id}/guest/accept`, { token: host.token, body: { userId: b.id } })).status, 409);

    // bisukan: izin dicabut, token baru tidak boleh kirim; nyalakan lagi
    const m = await api('POST', `/api/live/${id}/guest/mute`, { token: host.token, body: { muted: true } });
    assert.equal(m.body.guest.muted, true);
    assert.equal(perms().at(-1).body.permission.canPublish, false);
    assert.equal(verify((await api('GET', `/api/live/${id}`, { token: a.token })).body.livekit.token).video.canPublish, false);
    await api('POST', `/api/live/${id}/guest/mute`, { token: host.token, body: { muted: false } });
    assert.equal(perms().at(-1).body.permission.canPublish, true);

    // host menurunkan A, lalu menerima B; B turun sendiri
    assert.equal((await api('POST', `/api/live/${id}/guest/leave`, { token: host.token })).status, 200);
    assert.equal(perms().at(-1).body.identity, String(a.id));
    assert.equal(perms().at(-1).body.permission.canPublish, false);
    assert.equal((await api('GET', `/api/live/${id}`, { token: b.token })).body.guest, null);
    assert.equal((await api('POST', `/api/live/${id}/guest/accept`, { token: host.token, body: { userId: b.id } })).status, 200);
    assert.equal((await api('POST', `/api/live/${id}/guest/leave`, { token: b.token })).status, 200);
    assert.equal((await api('GET', `/api/live/${id}/guest/requests`, { token: host.token })).body.guest, null);

    // tolak & batal
    assert.equal((await api('POST', `/api/live/${id}/guest/request`, { token: a.token })).status, 201);
    assert.equal((await api('POST', `/api/live/${id}/guest/reject`, { token: host.token, body: { userId: a.id } })).body.pending, 0);
    assert.equal((await api('POST', `/api/live/${id}/guest/accept`, { token: host.token, body: { userId: a.id } })).status, 404, 'sudah ditolak');
    assert.equal((await api('POST', `/api/live/${id}/guest/request`, { token: b.token })).status, 201);
    assert.equal((await api('DELETE', `/api/live/${id}/guest/request`, { token: b.token })).status, 200);
    list = (await api('GET', `/api/live/${id}/guest/requests`, { token: host.token })).body;
    assert.equal(list.items.length, 0);

    // siaran Agora: kursi tamu tidak tersedia
    await db.query(`UPDATE live_streams SET provider = 'agora' WHERE id = $1`, [id]);
    const ag = await api('POST', `/api/live/${id}/guest/request`, { token: a.token });
    assert.equal(ag.status, 409);
    assert.equal(ag.body.error.code, 'GUEST_NOT_SUPPORTED');
  } finally {
    keys.forEach((k, i) => (config[k] = prev[i]));
    fake.close();
  }
});
