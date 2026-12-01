/**
 * Pengumuman host di layar live.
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

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64');
const upload = async (token, id, reason) => {
  const f = new FormData();
  f.append('file', new Blob([PNG], { type: 'image/png' }), 'snap.png');
  if (reason) f.append('reason', reason);
  const r = await fetch(`${base}/api/live/${id}/snapshot`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: f });
  return { status: r.status, body: await r.json().catch(() => null) };
};

test('bukti siaran: host unggah, admin lihat/minta/hapus, host lain ditolak, reason absent, bersih-bersih', async () => {
  await makeHost('hostsnap');
  await makeHost('hostsnap2');
  const tok = await login('hostsnap');
  const tok2 = await login('hostsnap2');
  const a = await api('POST', '/api/live/start', { token: tok, body: {} });
  const id = a.body.id;
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [id]);

  const cur = await api('GET', '/api/live/mine', { token: tok });
  assert.equal(cur.body.current.presenceMinutes, 5);

  assert.equal((await upload(tok2, id)).status, 404); // bukan siaran host ini
  const up = await upload(tok, id, 'auto');
  assert.equal(up.status, 201);
  assert.equal(up.body.reason, 'auto');
  const up2 = await upload(tok, id, 'aneh');
  assert.equal(up2.body.reason, 'manual');

  const l = await A('GET', `/api/admin/live/snapshots?streamId=${id}`);
  assert.equal(l.body.items.length, 2);
  assert.equal(l.body.items[0].hostName, 'hostsnap');
  assert.equal((await api('GET', '/api/admin/live/snapshots', { token: tok })).status, 403);

  // permintaan admin sampai ke app host lewat socket
  const got = new Promise((resolve, reject) => {
    const s = ioClient(base, { auth: { token: tok }, transports: ['websocket'] });
    s.on('live:snapshot-request', (p) => { s.close(); resolve(p); });
    s.on('connect', async () => { await A('POST', `/api/admin/live/${id}/snapshot-request`); });
    s.on('connect_error', reject);
    setTimeout(() => { s.close(); reject(new Error('timeout')); }, 4000);
  });
  assert.equal((await got).streamId, id);

  // cadangan: permintaan terbaca sekali lewat /live/mine
  await A('POST', `/api/admin/live/${id}/snapshot-request`);
  assert.equal((await api('GET', '/api/live/mine', { token: tok })).body.current.snapshotRequested, true);
  assert.equal((await api('GET', '/api/live/mine', { token: tok })).body.current.snapshotRequested, false);

  // hapus satu; kedaluwarsa dibersihkan
  assert.equal((await A('DELETE', `/api/admin/live/snapshots/${l.body.items[0].id}`)).status, 200);
  await db.query(`UPDATE live_snapshots SET created_at = now() - interval '10 days'`);
  assert.equal(await require('../src/services/liveSnap').cleanup(), 1);

  // host mengakhiri dengan alasan absent
  assert.equal((await api('POST', `/api/live/${id}/end`, { token: tok, body: { reason: 'absent' } })).status, 200);
  const row = await db.query(`SELECT ended_reason FROM live_streams WHERE id = $1`, [id]);
  assert.equal(row.rows[0].ended_reason, 'absent');
  assert.equal((await upload(tok, id)).status, 409); // sudah berakhir
});
