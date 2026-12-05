/**
 * Panel admin hanya lewat domain di ADMIN_HOST; domain lain dijawab 404.
 * PERINGATAN: database di DATABASE_URL akan DIKOSONGKAN.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');

process.env.NODE_ENV = 'test';
if (!process.env.DATABASE_URL || !/test/.test(process.env.DATABASE_URL)) {
  throw new Error('Set DATABASE_URL ke database khusus test (nama mengandung "test")');
}

const db = require('../src/db');
const { migrate } = require('../src/migrate');
const { createApp } = require('../src/app');

let server;
let port;

before(async () => {
  await db.query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
  await migrate();
  server = http.createServer(createApp());
  await new Promise((r) => server.listen(0, r));
  port = server.address().port;
});

after(async () => {
  delete process.env.ADMIN_HOST;
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await db.pool.end();
});

const get = (path, host) =>
  new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, headers: { host } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end();
  });

test('tanpa ADMIN_HOST panel tidak dibatasi', async () => {
  delete process.env.ADMIN_HOST;
  assert.equal(await get('/admin/', 'amoralive.net'), 200);
});

test('dengan ADMIN_HOST: hanya domain itu yang boleh membuka /admin dan /api/admin', async () => {
  process.env.ADMIN_HOST = 'api.amoralive.net';
  assert.equal(await get('/admin/', 'api.amoralive.net'), 200);
  assert.equal(await get('/admin/', 'API.amoralive.net:443'), 200);
  assert.equal(await get('/admin/', 'amoralive.net'), 404);
  assert.equal(await get('/admin/admin.js', 'www.amoralive.net'), 404);
  assert.equal(await get('/admin', '127.0.0.1:3000'), 404);
  // API admin: dari domain lain 404 (bukan 401), dari domain admin diteruskan ke pemeriksaan login
  assert.equal(await get('/api/admin/users', 'amoralive.net'), 404);
  assert.equal(await get('/api/admin/users', 'api.amoralive.net'), 401);
  // bagian lain tetap terbuka di domain mana pun
  assert.equal(await get('/health', 'amoralive.net'), 200);
  assert.equal(await get('/', 'amoralive.net'), 200);
  // beberapa domain dipisah koma
  process.env.ADMIN_HOST = 'api.amoralive.net, admin.amoralive.net';
  assert.equal(await get('/admin/', 'admin.amoralive.net'), 200);
  assert.equal(await get('/admin/', 'amoralive.net'), 404);
});
