/**
 * Unduhan & unggahan APK: token deploy, validasi berkas, unggah admin, tautan /amora.apk.
 * PERINGATAN: database di DATABASE_URL akan DIKOSONGKAN.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

process.env.NODE_ENV = 'test';
if (!process.env.DATABASE_URL || !/test/.test(process.env.DATABASE_URL)) {
  throw new Error('Set DATABASE_URL ke database khusus test (nama mengandung "test")');
}
process.env.APK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'apk-'));
process.env.APK_DEPLOY_TOKEN = 'token-deploy-uji-0123456789abcdef';

const db = require('../src/db');
const { migrate } = require('../src/migrate');
const { createApp } = require('../src/app');
const realtime = require('../src/realtime');

let server;
let base;
let adminToken;

const fakeApk = (size = 2 * 1024 * 1024, fill = 7) => {
  const b = Buffer.alloc(size, fill);
  b.write('PK\x03\x04', 0, 'latin1');
  return b;
};
const send = (p, body, headers = {}) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...headers }, body });

before(async () => {
  await db.query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
  await migrate();
  const hash = await bcrypt.hash('admin123', 4);
  await db.query(`INSERT INTO users (username, password_hash, display_name, role) VALUES ('admin', $1, 'Admin', 'admin')`, [hash]);
  server = http.createServer(createApp());
  realtime.attach(server);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: 'admin', password: 'admin123' }) });
  adminToken = (await r.json()).accessToken;
});

after(async () => {
  await new Promise((r) => server.close(r));
  realtime.close && realtime.close();
  await db.pool.end();
  fs.rmSync(process.env.APK_DIR, { recursive: true, force: true });
});

test('sebelum ada APK: /amora.apk 404 dan info kosong', async () => {
  assert.equal((await fetch(base + '/amora.apk')).status, 404);
  assert.deepEqual(await (await fetch(base + '/api/apk')).json(), { available: false });
});

test('unggah tanpa / dengan token salah ditolak', async () => {
  assert.equal((await send('/api/apk', fakeApk())).status, 401);
  assert.equal((await send('/api/apk', fakeApk(), { authorization: 'Bearer salah' })).status, 401);
});

test('berkas bukan APK atau terlalu kecil ditolak', async () => {
  const h = { authorization: `Bearer ${process.env.APK_DEPLOY_TOKEN}` };
  assert.equal((await send('/api/apk', Buffer.alloc(2 * 1024 * 1024, 1), h)).status, 400);
  assert.equal((await send('/api/apk', fakeApk(1000), h)).status, 400);
  assert.equal((await fetch(base + '/amora.apk')).status, 404);
});

test('unggah dengan token deploy lalu unduh isi yang sama', async () => {
  const body = fakeApk();
  const r = await send('/api/apk', body, { authorization: `Bearer ${process.env.APK_DEPLOY_TOKEN}`, 'x-apk-version': 'abc1234' });
  assert.equal(r.status, 201);
  const j = await r.json();
  assert.equal(j.apk.source, 'ci');
  assert.equal(j.apk.version, 'abc1234');
  assert.equal(j.apk.size, body.length);
  const d = await fetch(base + '/amora.apk');
  assert.equal(d.status, 200);
  assert.match(d.headers.get('content-disposition'), /amora\.apk/);
  assert.ok(Buffer.from(await d.arrayBuffer()).equals(body));
  const info = await (await fetch(base + '/api/apk')).json();
  assert.equal(info.available, true);
  assert.equal(info.size, body.length);
});

test('halaman depan memakai /amora.apk bila tautan unduh kosong', async () => {
  const html = await (await fetch(base + '/')).text();
  assert.match(html, /href="\/amora\.apk" id="dl"/);
});

test('admin: lihat info dan unggah manual; non-admin ditolak', async () => {
  const auth = { authorization: `Bearer ${adminToken}` };
  const g = await (await fetch(base + '/api/admin/apk', { headers: auth })).json();
  assert.equal(g.apk.source, 'ci');
  assert.equal(g.deployEnabled, true);
  assert.equal((await fetch(base + '/api/admin/apk')).status, 401);
  const body = fakeApk(3 * 1024 * 1024, 9);
  const r = await send('/api/admin/apk', body, auth);
  assert.equal(r.status, 201);
  assert.equal((await r.json()).apk.source, 'admin');
  const d = await fetch(base + '/amora.apk');
  assert.ok(Buffer.from(await d.arrayBuffer()).equals(body));
});

test('token deploy dimatikan bila tidak diatur', async () => {
  const keep = process.env.APK_DEPLOY_TOKEN;
  process.env.APK_DEPLOY_TOKEN = '';
  try {
    assert.equal((await send('/api/apk', fakeApk(), { authorization: 'Bearer ' })).status, 401);
  } finally {
    process.env.APK_DEPLOY_TOKEN = keep;
  }
});
