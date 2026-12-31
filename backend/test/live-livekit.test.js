/**
 * Live lewat LiveKit (server sendiri): token dari server, detak host, status live/terputus, penonton token terpisah,
 * room ditutup lewat API LiveKit saat siaran berakhir.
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


test('livekit: token host boleh kirim video, penonton hanya menonton, detak membuat live, room ditutup saat berakhir', async () => {
  const config = require('../src/config');
  const keys = ['liveProvider', 'livekitUrl', 'livekitApiUrl', 'livekitApiKey', 'livekitApiSecret'];
  const prev = keys.map((k) => config[k]);
  // Server LiveKit tiruan: mencatat panggilan RoomService
  const calls = [];
  const fake = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      calls.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(b || '{}') });
      res.setHeader('content-type', 'application/json');
      res.end('{}');
    });
  });
  await new Promise((r) => fake.listen(0, r));
  config.liveProvider = 'livekit';
  config.livekitUrl = 'wss://live.example.test';
  config.livekitApiUrl = `http://127.0.0.1:${fake.address().port}`;
  config.livekitApiKey = 'APIuji123';
  config.livekitApiSecret = 'rahasia-livekit-uji-yang-cukup-panjang-123';
  const verify = (t) => jwt.verify(t, config.livekitApiSecret, { algorithms: ['HS256'] });
  try {
    const host = await makeHost('hostlk');
    const viewer = await register('penontonlk');
    const st = await api('POST', '/api/live/start', { token: host.token, body: { title: 'LiveKit uji' } });
    assert.equal(st.status, 201, JSON.stringify(st.body));
    assert.equal(st.body.provider, 'livekit');
    assert.equal(st.body.rtmpUrl, null);
    assert.equal(st.body.agora, null);
    assert.equal(st.body.livekit.url, 'wss://live.example.test');
    assert.equal(st.body.livekit.room, st.body.publicId);
    assert.equal(st.body.livekit.identity, String(host.id));
    const ht = verify(st.body.livekit.token);
    assert.equal(ht.iss, 'APIuji123');
    assert.equal(ht.sub, String(host.id));
    assert.deepEqual(ht.video, { room: st.body.publicId, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: false });
    const mine = (await api('GET', '/api/live/mine', { token: host.token })).body;
    assert.equal(mine.provider, 'livekit');
    assert.equal(mine.livekitUrl, 'wss://live.example.test');
    assert.equal(mine.agoraAppId, null);

    await live.syncAgora();
    assert.equal((await db.query(`SELECT status FROM live_streams WHERE id = $1`, [st.body.id])).rows[0].status, 'waiting');
    assert.equal((await api('POST', `/api/live/${st.body.id}/heartbeat`, { token: host.token })).status, 200);
    await live.syncOnce();
    assert.equal((await db.query(`SELECT status FROM live_streams WHERE id = $1`, [st.body.id])).rows[0].status, 'live');

    const d = (await api('GET', `/api/live/${st.body.id}`, { token: viewer.token })).body;
    assert.equal(d.provider, 'livekit');
    assert.equal(d.playbackUrl, null);
    assert.equal(d.agora, null);
    assert.equal(d.livekit.room, st.body.publicId);
    assert.equal(d.livekit.identity, String(viewer.id));
    const vt = verify(d.livekit.token);
    assert.equal(vt.video.canPublish, false, 'penonton tidak boleh menyiarkan');
    assert.equal(vt.video.canSubscribe, true);
    assert.equal((await api('GET', `/api/live/${st.body.id}`, { token: host.token })).body.livekit, null);

    // host mengakhiri: room ditutup lewat API dengan token admin room
    assert.equal((await api('POST', `/api/live/${st.body.id}/end`, { token: host.token })).status, 200);
    for (let i = 0; i < 50 && !calls.length; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, '/twirp/livekit.RoomService/DeleteRoom');
    assert.deepEqual(calls[0].body, { room: st.body.publicId });
    const at = verify(calls[0].auth.replace(/^Bearer /, ''));
    assert.equal(at.video.roomAdmin, true);
    assert.equal(at.video.room, st.body.publicId);

    // tanpa API key/secret: token null (app akan menampilkan pesan), tidak error
    config.livekitApiKey = '';
    const again = await api('POST', '/api/live/start', { token: host.token, body: {} });
    assert.equal(again.status, 201);
    assert.equal(again.body.livekit.token, null);
    await live.endByHost(host.id, again.body.id);
  } finally {
    keys.forEach((k, i) => (config[k] = prev[i]));
    fake.closeAllConnections();
    await new Promise((r) => fake.close(r));
  }
});

test('livekit: alamat API default dari LIVEKIT_URL', () => {
  const config = require('../src/config');
  const lk = require('../src/services/livekit');
  const prev = [config.livekitUrl, config.livekitApiUrl];
  try {
    config.livekitApiUrl = '';
    config.livekitUrl = 'wss://live.amoralive.net/';
    assert.equal(lk.apiBase(), 'https://live.amoralive.net');
    config.livekitUrl = 'ws://127.0.0.1:7880';
    assert.equal(lk.apiBase(), 'http://127.0.0.1:7880');
  } finally {
    [config.livekitUrl, config.livekitApiUrl] = prev;
  }
});

test('livekit: host uji (LIVEKIT_TEST_HOSTS) memakai LiveKit walau penyedia server Agora; host lain tetap Agora', async () => {
  const config = require('../src/config');
  const keys = ['liveProvider', 'agoraAppId', 'agoraAppCertificate', 'livekitUrl', 'livekitApiUrl', 'livekitApiKey', 'livekitApiSecret', 'livekitTestHosts'];
  const prev = keys.map((k) => config[k]);
  try {
    const tester = await makeHost('hostujilk');
    const biasa = await makeHost('hostbiasa');
    const viewer = await register('penontonuji');
    config.liveProvider = 'agora';
    config.agoraAppId = '0123456789abcdef0123456789abcdef';
    config.agoraAppCertificate = 'fedcba9876543210fedcba9876543210';
    config.livekitUrl = 'wss://live.example.test';
    config.livekitApiUrl = 'http://127.0.0.1:9'; // tidak ada server: tutup room gagal diam-diam
    config.livekitApiKey = 'APIuji123';
    config.livekitApiSecret = 'rahasia-livekit-uji-yang-cukup-panjang-123';
    config.livekitTestHosts = [tester.id];
    // LiveKit otomatis mati: hanya host uji
    await db.query(`INSERT INTO settings (key, value) VALUES ('livekit_auto', '0') ON CONFLICT (key) DO UPDATE SET value = '0'`);

    assert.equal((await api('GET', '/api/live/mine?lk=1', { token: tester.token })).body.provider, 'livekit');
    assert.equal((await api('GET', '/api/live/mine?lk=1', { token: biasa.token })).body.provider, 'agora');
    // APK lama (tanpa LiveKit) milik host uji tetap Agora, tidak jatuh ke RTMP
    assert.equal((await api('GET', '/api/live/mine', { token: tester.token })).body.provider, 'agora');

    const a = (await api('POST', '/api/live/start', { token: tester.token, body: { title: 'uji', lk: true } })).body;
    const b = (await api('POST', '/api/live/start', { token: biasa.token, body: { title: 'biasa' } })).body;
    assert.equal(a.provider, 'livekit');
    assert.ok(a.livekit && a.livekit.token);
    assert.equal(a.agora, null);
    assert.equal(b.provider, 'agora');
    assert.ok(b.agora && b.agora.token);

    // keduanya live lewat detak (sinkron mode Agora mencakup siaran LiveKit)
    await api('POST', `/api/live/${a.id}/heartbeat`, { token: tester.token });
    await api('POST', `/api/live/${b.id}/heartbeat`, { token: biasa.token });
    await live.syncOnce();
    const da = (await api('GET', `/api/live/${a.id}`, { token: viewer.token })).body;
    const dbb = (await api('GET', `/api/live/${b.id}`, { token: viewer.token })).body;
    assert.equal(da.status, 'live');
    assert.equal(da.provider, 'livekit');
    assert.ok(da.livekit && da.livekit.token);
    assert.equal(da.agora, null);
    assert.equal(dbb.provider, 'agora');
    assert.ok(dbb.agora && dbb.agora.token);
    assert.equal(dbb.livekit, null);

    // tanpa API key LiveKit: host uji kembali ke Agora (tidak macet)
    config.livekitApiKey = '';
    assert.equal((await api('GET', '/api/live/mine?lk=1', { token: tester.token })).body.provider, 'agora');
    await live.endByHost(tester.id, a.id);
    await live.endByHost(biasa.id, b.id);
  } finally {
    keys.forEach((k, i) => (config[k] = prev[i]));
  }
});

test('livekit otomatis (livekit_auto=1): semua host APK baru memakai LiveKit, APK lama tetap Agora', async () => {
  const config = require('../src/config');
  const keys = ['liveProvider', 'agoraAppId', 'agoraAppCertificate', 'livekitUrl', 'livekitApiUrl', 'livekitApiKey', 'livekitApiSecret', 'livekitTestHosts'];
  const prev = keys.map((k) => config[k]);
  try {
    const baru = await makeHost('hostapkbaru');
    const lama = await makeHost('hostapklama');
    config.liveProvider = 'agora';
    config.agoraAppId = '0123456789abcdef0123456789abcdef';
    config.agoraAppCertificate = 'fedcba9876543210fedcba9876543210';
    config.livekitUrl = 'wss://live.example.test';
    config.livekitApiUrl = 'http://127.0.0.1:9';
    config.livekitApiKey = 'APIuji123';
    config.livekitApiSecret = 'rahasia-livekit-uji-yang-cukup-panjang-123';
    config.livekitTestHosts = [];
    await db.query(`INSERT INTO settings (key, value) VALUES ('livekit_auto', '1') ON CONFLICT (key) DO UPDATE SET value = '1'`);

    assert.equal((await api('GET', '/api/live/mine?lk=1', { token: baru.token })).body.provider, 'livekit');
    assert.equal((await api('GET', '/api/live/mine', { token: lama.token })).body.provider, 'agora');
    const a = (await api('POST', '/api/live/start', { token: baru.token, body: { title: 'baru', lk: true } })).body;
    const b = (await api('POST', '/api/live/start', { token: lama.token, body: { title: 'lama' } })).body;
    assert.equal(a.provider, 'livekit');
    assert.ok(a.livekit && a.livekit.token);
    assert.equal(b.provider, 'agora');
    // tanpa API key LiveKit: kembali ke Agora walau otomatis aktif
    config.livekitApiKey = '';
    assert.equal((await api('GET', '/api/live/mine?lk=1', { token: baru.token })).body.provider, 'agora');
    await live.endByHost(baru.id, a.id);
    await live.endByHost(lama.id, b.id);
  } finally {
    keys.forEach((k, i) => (config[k] = prev[i]));
    await db.query(`DELETE FROM settings WHERE key = 'livekit_auto'`);
  }
});
