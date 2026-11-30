/**
 * Banner beranda: API publik (hanya yang aktif), kelola dari admin, validasi tautan, banner contoh.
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
const banners = require('../src/services/banners');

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

test('banner contoh dibuat sekali saat tabel kosong; tampil di API pengguna dengan URL penuh', async () => {
  assert.equal(await banners.seedDefaults(), 3);
  assert.equal(await banners.seedDefaults(), 0, 'tidak digandakan');
  const u = await api('POST', '/api/auth/register', { body: { username: 'userban', password: 'rahasia123', displayName: 'UserBan' } });
  const list = (await api('GET', '/api/banners', { token: u.body.accessToken })).body;
  assert.equal(list.length, 3);
  assert.equal(list[0].linkType, 'whatsapp');
  assert.equal(list[0].linkValue, '6281310731314');
  assert.match(list[0].imageUrl, /^http:\/\/127\.0\.0\.1:\d+\/uploads\/seed-banner-agency\.jpg$/);
  const img = await fetch(list[0].imageUrl);
  assert.equal(img.status, 200);
});

test('admin: tambah, ubah, nonaktifkan, hapus; validasi tautan; pengguna biasa tidak bisa', async () => {
  const u = await api('POST', '/api/auth/login', { body: { login: 'userban', password: 'rahasia123' } });
  assert.equal((await api('GET', '/api/admin/banners', { token: u.body.accessToken })).status, 403);

  const mk = (b) => api('POST', '/api/admin/banners', { token: admin, body: { imageUrl: 'https://example.com/x.jpg', ...b } });
  assert.equal((await mk({ linkType: 'whatsapp', linkValue: '123' })).status, 400, 'nomor tidak valid');
  assert.equal((await mk({ linkType: 'route', linkValue: 'topup' })).status, 400, 'halaman harus diawali /');
  assert.equal((await mk({ linkType: 'url', linkValue: 'http://tidak-aman.test' })).status, 400, 'hanya https');
  assert.equal((await mk({ linkType: 'url', linkValue: '' })).status, 400);
  const wa = await mk({ title: 'WA', linkType: 'whatsapp', linkValue: '0812 3456 7890', sortOrder: 0 });
  assert.equal(wa.status, 201, JSON.stringify(wa.body));
  assert.equal(wa.body.linkValue, '6281234567890', 'nomor dinormalkan ke 62');
  const none = await mk({ title: 'Polos' });
  assert.equal(none.status, 201);
  assert.equal(none.body.linkType, 'none');

  // urutan: WA (0) tampil lebih dulu daripada banner contoh (1,2,3)
  const list = (await api('GET', '/api/banners', { token: u.body.accessToken })).body;
  assert.equal(list[0].title, 'WA');

  // nonaktif tidak tampil untuk pengguna
  assert.equal((await api('PATCH', `/api/admin/banners/${wa.body.id}`, { token: admin, body: { active: false } })).status, 200);
  const after = (await api('GET', '/api/banners', { token: u.body.accessToken })).body;
  assert.ok(!after.some((b) => b.id === wa.body.id));
  assert.ok((await api('GET', '/api/admin/banners', { token: admin })).body.some((b) => b.id === wa.body.id), 'admin tetap melihat');

  assert.equal((await api('DELETE', `/api/admin/banners/${wa.body.id}`, { token: admin })).status, 200);
  assert.equal((await api('DELETE', `/api/admin/banners/${wa.body.id}`, { token: admin })).status, 404);
});
