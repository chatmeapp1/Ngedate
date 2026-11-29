/**
 * Live lewat Agora: token dari server, detak host, status live/terputus, penonton mendapat token terpisah.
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

test('agora: host mendapat token penyiar, penonton token terpisah, detak membuat live, tanpa detak terputus lalu berakhir', async () => {
  const config = require('../src/config');
  const prev = [config.liveProvider, config.agoraAppId, config.agoraAppCertificate];
  config.liveProvider = 'agora';
  config.agoraAppId = '0123456789abcdef0123456789abcdef';
  config.agoraAppCertificate = 'fedcba9876543210fedcba9876543210';
  try {
    const host = await makeHost('hostagora');
    const viewer = await register('penontonagora');
    const st = await api('POST', '/api/live/start', { token: host.token, body: { title: 'Agora uji' } });
    assert.equal(st.status, 201, JSON.stringify(st.body));
    assert.equal(st.body.provider, 'agora');
    assert.equal(st.body.rtmpUrl, null);
    assert.equal(st.body.streamKey, null);
    assert.equal(st.body.agora.appId, config.agoraAppId);
    assert.equal(st.body.agora.channel, st.body.publicId);
    assert.equal(st.body.agora.uid, host.id);
    assert.match(st.body.agora.token, /^007/, 'token AccessToken2');
    assert.equal((await api('GET', '/api/live/mine', { token: host.token })).body.provider, 'agora');

    // belum ada detak: belum live
    await live.syncAgora();
    assert.equal((await db.query(`SELECT status FROM live_streams WHERE id = $1`, [st.body.id])).rows[0].status, 'waiting');
    // hanya pemilik yang boleh mengirim detak
    assert.equal((await api('POST', `/api/live/${st.body.id}/heartbeat`, { token: viewer.token })).status, 404);
    assert.equal((await api('POST', `/api/live/${st.body.id}/heartbeat`, { token: host.token })).status, 200);
    await live.syncAgora();
    assert.equal((await db.query(`SELECT status FROM live_streams WHERE id = $1`, [st.body.id])).rows[0].status, 'live');

    // penonton: token berbeda (subscriber) dengan uid sendiri; host tidak mendapat data penonton
    const d = (await api('GET', `/api/live/${st.body.id}`, { token: viewer.token })).body;
    assert.equal(d.provider, 'agora');
    assert.equal(d.playbackUrl, null);
    assert.equal(d.agora.channel, st.body.publicId);
    assert.equal(d.agora.uid, viewer.id);
    assert.match(d.agora.token, /^007/);
    assert.notEqual(d.agora.token, st.body.agora.token);
    assert.equal((await api('GET', `/api/live/${st.body.id}`, { token: host.token })).body.agora, null);
    assert.equal((await api('GET', '/api/live', { token: viewer.token })).body.length, 1);

    // detak berhenti: ditandai terputus, lalu berakhir setelah masa tunggu
    await db.query(`UPDATE live_streams SET last_beat_at = now() - interval '30 seconds' WHERE id = $1`, [st.body.id]);
    await live.syncAgora();
    let row = (await db.query(`SELECT status, disconnected_at FROM live_streams WHERE id = $1`, [st.body.id])).rows[0];
    assert.equal(row.status, 'live');
    assert.ok(row.disconnected_at, 'terputus');
    await db.query(`UPDATE live_streams SET disconnected_at = now() - interval '2 minutes' WHERE id = $1`, [st.body.id]);
    await live.syncAgora();
    row = (await db.query(`SELECT status, ended_reason FROM live_streams WHERE id = $1`, [st.body.id])).rows[0];
    assert.deepEqual([row.status, row.ended_reason], ['ended', 'dropped']);
    assert.equal((await api('POST', `/api/live/${st.body.id}/heartbeat`, { token: host.token })).status, 404, 'siaran berakhir');

    // tanpa App Certificate (mode App ID saja): tanpa token
    config.agoraAppCertificate = '';
    const again = await api('POST', '/api/live/start', { token: host.token, body: {} });
    assert.equal(again.status, 201);
    assert.equal(again.body.agora.token, null);
    await live.endByHost(host.id, again.body.id);
  } finally {
    [config.liveProvider, config.agoraAppId, config.agoraAppCertificate] = prev;
  }
});
