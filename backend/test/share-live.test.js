/**
 * Tautan bagikan live: /share/live?id=<id host> (publik, tanpa login).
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
const realtime = require('../src/realtime');

let server;
let base;

before(async () => {
  await db.query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
  await migrate();
  server = http.createServer(createApp());
  realtime.attach(server);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await db.pool.end();
});

test('halaman bagikan: host live membuka amora://live/<id>, host tidak live tetap tampil, id ngawur tidak error', async () => {
  const u = await db.query(`INSERT INTO users (username, password_hash, display_name, role, status) VALUES ('hostshare', 'x', 'Host <b>Share</b>', 'host', 'active') RETURNING id`);
  const hostId = Number(u.rows[0].id);
  // tidak live
  let r = await fetch(`${base}/share/live?id=${hostId}`, { headers: { 'user-agent': 'iPhone' } });
  assert.equal(r.status, 200);
  let html = await r.text();
  assert.match(html, /sedang tidak live/);
  assert.ok(!html.includes('<b>Share</b>'), 'nama harus di-escape');
  // live
  const s = await db.query(`INSERT INTO live_streams (host_id, public_id, secret_hash, status, started_at) VALUES ($1, 'pubshare1', 'h', 'live', now()) RETURNING id`, [hostId]);
  r = await fetch(`${base}/share/live?id=${hostId}`, { headers: { 'user-agent': 'iPhone' } });
  html = await r.text();
  assert.ok(html.includes(`amora://live/${s.rows[0].id}`));
  r = await fetch(`${base}/share/live?id=${hostId}`, { headers: { 'user-agent': 'Android 14' } });
  html = await r.text();
  assert.ok(html.includes(`intent://live/${s.rows[0].id}`) && html.includes('package=app.amora.chat'));
  // Android: percobaan otomatis kembali ke halaman share (bukan halaman depan); setelah noauto tidak ada skrip lagi
  assert.ok(html.includes('<script>') && html.includes(encodeURIComponent(`${base}/share/live?id=${hostId}&noauto=1`)));
  r = await fetch(`${base}/share/live?id=${hostId}&noauto=1`, { headers: { 'user-agent': 'Android 14' } });
  html = await r.text();
  assert.ok(!html.includes('<script>'), 'tanpa pengalihan otomatis setelah noauto');
  assert.ok(html.includes(`S.browser_fallback_url=${encodeURIComponent(`${base}/#unduh`)}`), 'tombol: kalau app belum ada, ke tautan unduh');
  // id tidak dikenal / ngawur
  for (const q of ['id=999999999', 'id=abc', '']) {
    r = await fetch(`${base}/share/live?${q}`);
    assert.equal(r.status, 200);
  }
});

test('tombol Unduh Amora: bawaan ke bagian unduh, tautan dari pengaturan admin dipakai di halaman share dan halaman depan, tautan tidak aman ditolak', async () => {
  const bcrypt = require('bcryptjs');
  await db.query(`INSERT INTO users (username, password_hash, display_name, role) VALUES ('adminshare', $1, 'Admin', 'admin')`, [await bcrypt.hash('admin123', 4)]);
  const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: 'adminshare', password: 'admin123' }) });
  const token = (await login.json()).accessToken;
  const set = (v) => fetch(`${base}/api/admin/settings`, { method: 'PATCH', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ app_download_url: v }) });

  let html = await (await fetch(`${base}/share/live?id=1`)).text();
  assert.ok(html.includes('/#unduh'), 'bawaan menuju bagian unduh halaman depan');
  assert.ok((await (await fetch(`${base}/`)).text()).includes('href="#" id="dl"'));

  for (const bad of ['http://x.test/a.apk', 'javascript:alert(1)', 'https://x.test/a b', 'https://x.test/"onclick="x']) {
    assert.equal((await set(bad)).status, 400, bad);
  }
  assert.equal((await set('https://play.google.com/store/apps/details?id=app.amora.chat&hl=id')).status, 200);
  html = await (await fetch(`${base}/share/live?id=1`)).text();
  assert.ok(html.includes('href="https://play.google.com/store/apps/details?id=app.amora.chat&amp;hl=id"'));
  const home = await (await fetch(`${base}/`)).text();
  assert.ok(home.includes('id="dl"') && home.includes('href="https://play.google.com/store/apps/details?id=app.amora.chat&amp;hl=id" id="dl"'));
  assert.equal((await set('')).status, 200);
});
