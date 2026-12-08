/**
 * Umpan balik pengguna/host dan balasan admin.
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

test('umpan balik: kirim, admin membalas, pengguna melihat balasan & notifikasi, tanda dibaca', async () => {
  const u = await register('pengirimfb');
  const other = await register('lainfb');
  // validasi
  assert.equal((await api('POST', '/api/feedback', { token: u.token, body: { message: 'x' } })).status, 400);
  assert.equal((await api('POST', '/api/feedback', { token: u.token, body: { message: 'halo admin tolong', category: 'ngawur' } })).status, 400);
  assert.equal((await api('POST', '/api/feedback', { body: { message: 'tanpa login' } })).status, 401);

  for (const cat of ['payment', 'video', 'account', 'report', 'suggestion']) {
    const ok = await api('POST', '/api/feedback', { token: other.token, body: { message: 'uji kategori ' + cat, category: cat } });
    assert.equal(ok.status, 201, cat);
  }
  const c = await api('POST', '/api/feedback', { token: u.token, body: { message: 'Tombol live agak lambat', category: 'bug' } });
  assert.equal(c.status, 201);
  assert.equal(c.body.status, 'open');
  const id = c.body.id;

  // admin melihat antrean; pengguna lain tidak bisa memakai jalur admin
  assert.equal((await api('GET', '/api/admin/feedback', { token: u.token })).status, 403);
  const q = (await api('GET', '/api/admin/feedback?status=open', { token: admin })).body;
  assert.ok(q.find((x) => x.id === id && x.user.username === 'pengirimfb'));
  assert.equal((await api('GET', '/api/admin/stats', { token: admin })).body.pending.feedback >= 1, true);

  assert.equal((await api('POST', `/api/admin/feedback/${id}/reply`, { token: admin, body: { reply: '' } })).status, 400);
  assert.equal((await api('POST', `/api/admin/feedback/${id}/reply`, { token: admin, body: { reply: 'Sudah kami perbaiki, terima kasih.' } })).status, 200);

  assert.equal((await api('GET', '/api/feedback/unread', { token: u.token })).body.unread, 1);
  const mine = (await api('GET', '/api/feedback', { token: u.token })).body;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].status, 'replied');
  assert.equal(mine[0].reply, 'Sudah kami perbaiki, terima kasih.');
  assert.equal(mine[0].unread, true);
  // pengguna lain tidak melihat milik orang
  assert.equal((await api('GET', '/api/feedback', { token: other.token })).body.every((x) => x.message.startsWith('uji kategori')), true);

  const notes = (await api('GET', '/api/notifications', { token: u.token })).body;
  assert.ok(JSON.stringify(notes).includes('membalas umpan balik'));

  await api('POST', '/api/feedback/seen', { token: u.token });
  assert.equal((await api('GET', '/api/feedback/unread', { token: u.token })).body.unread, 0);
  assert.equal((await api('GET', '/api/admin/feedback?status=open', { token: admin })).body.find((x) => x.id === id), undefined);
});

test('umpan balik: maksimal 5 per 24 jam', async () => {
  const u = await register('spamfb');
  for (let i = 0; i < 5; i++) assert.equal((await api('POST', '/api/feedback', { token: u.token, body: { message: 'pesan nomor ' + i } })).status, 201);
  assert.equal((await api('POST', '/api/feedback', { token: u.token, body: { message: 'pesan keenam' } })).status, 400);
});
