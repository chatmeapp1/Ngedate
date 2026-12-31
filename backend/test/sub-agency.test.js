/**
 * Sub-agency: pendaftaran lewat tautan agency, persetujuan admin, dan bagian 2% agency induk dari komisi sub-agency.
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
const wallet = require('../src/services/wallet');
const { getSettings } = require('../src/services/settings');

let server;
let base;
let admin;
let parent;
let sub;
let host;

async function api(method, p, { token, body } = {}) {
  const res = await fetch(base + p, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null), text: res.headers.get('content-type')?.includes('json') ? null : await res.text().catch(() => null) };
}
const A = (method, p, body) => api(method, p, { token: admin, body });
const bal = async (id) => (await db.query(`SELECT balance, earnings_total FROM agencies WHERE id = $1`, [id])).rows[0];
const pay = async (total) => db.tx(async (c) => wallet.payHost(c, host, total, await getSettings(c), 'chat', { type: 'test', id: 1 }));

before(async () => {
  await db.query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
  await migrate();
  const hash = await bcrypt.hash('admin123', 4);
  await db.query(`INSERT INTO users (username, password_hash, display_name, role) VALUES ('admin', $1, 'Admin', 'admin')`, [hash]);
  server = http.createServer(createApp());
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await api('POST', '/api/auth/login', { body: { login: 'admin', password: 'admin123' } })).body.accessToken;
  parent = (await A('POST', '/api/admin/agencies', { name: 'Induk <b>', code: 'INDUK1', commissionRate: 0.1 })).body;
  await A('PUT', `/api/admin/agencies/${parent.id}/login`, { username: 'induk', password: 'rahasia123' });
});

after(async () => {
  await new Promise((r) => server.close(r));
  await db.pool.end();
});

test('halaman /daftar-agency: kode valid menampilkan formulir, kode salah tidak', async () => {
  const ok = await (await fetch(base + '/daftar-agency?ref=induk1')).text();
  assert.match(ok, /Induk &lt;b&gt;/);
  assert.match(ok, /value="INDUK1"/);
  assert.doesNotMatch(ok, /\{\{/);
  const bad = await (await fetch(base + '/daftar-agency?ref=TIDAKADA')).text();
  assert.match(bad, /tidak valid/);
  assert.match(bad, /<form class="card" id="form" hidden>/);
});

test('pendaftaran, penolakan username kembar, lalu persetujuan admin membuat sub-agency', async () => {
  const bad = await api('POST', '/api/agency/apply', { body: { ref: 'NOPE99', name: 'X', contact: '62812345678', username: 'subsatu', password: 'rahasia123' } });
  assert.equal(bad.status, 400);
  const dup = await api('POST', '/api/agency/apply', { body: { ref: 'INDUK1', name: 'Sub Satu', contact: '62812345678', username: 'induk', password: 'rahasia123' } });
  assert.equal(dup.status, 400);
  const r = await api('POST', '/api/agency/apply', { body: { ref: 'INDUK1', name: 'Sub Satu', contact: '62812345678', username: 'subsatu', password: 'rahasia123' } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const again = await api('POST', '/api/agency/apply', { body: { ref: 'INDUK1', name: 'Sub Dua', contact: '62812345678', username: 'SubSatu', password: 'rahasia123' } });
  assert.equal(again.status, 400);

  const list = await A('GET', '/api/admin/agency-applications');
  assert.equal(list.body.length, 1);
  assert.equal(list.body[0].parent.code, 'INDUK1');
  const ap = await A('POST', `/api/admin/agency-applications/${list.body[0].id}/approve`, { commissionRate: 0.1 });
  assert.equal(ap.status, 200, JSON.stringify(ap.body));
  sub = ap.body;
  const twice = await A('POST', `/api/admin/agency-applications/${list.body[0].id}/approve`, {});
  assert.equal(twice.status, 400);

  // Sub-agency bisa masuk panel dengan password dari formulir
  const login = await api('POST', '/api/agency/login', { body: { username: 'subsatu', password: 'rahasia123' } });
  assert.equal(login.status, 200);
  const agencies = (await A('GET', '/api/admin/agencies')).body;
  assert.equal(agencies.find((a) => a.id === sub.id).parentName, 'Induk <b>');
});

test('komisi sub-agency: induk menerima 2% dari komisi, host dan app tidak berubah', async () => {
  const u = await db.query(`INSERT INTO users (username, password_hash, display_name, role, host_status, agency_id) VALUES ('hostsub', 'x', 'Host Sub', 'host', 'approved', $1) RETURNING id`, [sub.id]);
  host = Number(u.rows[0].id);
  // chat 10000 koin: host 30% = 3000, komisi sub-agency 10% = 300 -> induk 6, sub 294
  const r = await pay(10000);
  assert.equal(r.host, 3000);
  assert.equal(r.agency, 300);
  assert.equal(r.platform, 7000 - 300);
  assert.equal(Number((await bal(parent.id)).balance), 6);
  assert.equal(Number((await bal(sub.id)).balance), 294);

  // komisi kecil (3 diamond): 2% = 0,06 dikumpulkan, tidak hilang
  for (let i = 0; i < 20; i++) await pay(100);
  // 20 x 3 = 60 diamond komisi -> 1,2 untuk induk -> 1 dibayar, 0,2 tersimpan
  assert.equal(Number((await bal(parent.id)).balance), 7);
  assert.equal(Number((await bal(sub.id)).balance), 294 + 59);
  const total = await db.query(`SELECT COALESCE(SUM(amount),0)::int AS s FROM agency_earnings`);
  assert.equal(total.rows[0].s, 300 + 60);

  // Panel induk melihat sub-agency dan komisi darinya
  const tok = (await api('POST', '/api/agency/login', { body: { username: 'induk', password: 'rahasia123' } })).body.accessToken;
  const d = (await api('GET', '/api/agency/sub-agencies', { token: tok })).body;
  assert.equal(d.rate, 0.02);
  assert.equal(d.subAgencies.length, 1);
  assert.equal(d.subAgencies[0].earned, 7);
  const e = (await api('GET', '/api/agency/earnings', { token: tok })).body;
  assert.ok(e.every((x) => x.subAgency && x.subAgency.id === sub.id));

  // Induk nonaktif: sub-agency menerima komisi penuh
  await A('PATCH', `/api/admin/agencies/${parent.id}`, { active: false });
  await pay(10000);
  assert.equal(Number((await bal(sub.id)).balance), 294 + 59 + 300);
  assert.equal(Number((await bal(parent.id)).balance), 7);
});

test('admin bisa menolak pendaftaran dan mengatur persen induk', async () => {
  await A('PATCH', `/api/admin/agencies/${parent.id}`, { active: true });
  await api('POST', '/api/agency/apply', { body: { ref: 'INDUK1', name: 'Sub Tolak', contact: '62812345678', username: 'subtolak', password: 'rahasia123' } });
  const list = (await A('GET', '/api/admin/agency-applications')).body;
  const rj = await A('POST', `/api/admin/agency-applications/${list[0].id}/reject`, { note: 'Data kurang' });
  assert.equal(rj.status, 200);
  assert.equal((await A('PATCH', '/api/admin/settings', { sub_agency_rate: 0.9 })).status, 400);
});
