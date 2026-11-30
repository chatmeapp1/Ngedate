/**
 * Papan peringkat memuat gift dari siaran live (tab Gifts, Senders, Host).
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

test('gift dari live masuk ke peringkat Gifts, Senders, dan Host', async () => {
  const host = await makeHost('hostrank');
  await db.query(`UPDATE users SET verified = true WHERE id = $1`, [host.id]);
  const fan = await register('fanrank');
  await db.query(`UPDATE users SET coins = 1000000 WHERE id = $1`, [fan.id]);
  const gid = Number((await db.query(`INSERT INTO gifts (name, price, icon) VALUES ('Sport', 200000, '🏎️') RETURNING id`)).rows[0].id);
  const hostTok = (await api('POST', '/api/auth/login', { body: { login: 'hostrank', password: 'rahasia123' } })).body.accessToken;
  const a = await api('POST', '/api/live/start', { token: hostTok, body: {} });
  assert.equal(a.status, 201, JSON.stringify(a.body));
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [a.body.id]);
  const r = await api('POST', `/api/live/${a.body.id}/gift`, { token: fan.token, body: { giftId: gid, count: 1 } });
  assert.equal(r.status, 201, JSON.stringify(r.body));

  for (const period of ['week', 'all']) {
    const g = (await api('GET', `/api/rankings?type=gifts&period=${period}`, { token: fan.token })).body;
    const e = g.items.find((x) => x.gift.name === 'Sport');
    assert.ok(e, `gift live ada di peringkat gifts (${period})`);
    assert.equal(e.score, 200000);
    assert.equal(e.sender.displayName, 'fanrank');
    assert.equal(e.host.displayName, 'hostrank');
    const s = (await api('GET', `/api/rankings?type=senders&period=${period}`, { token: fan.token })).body;
    assert.equal(s.items.find((x) => x.displayName === 'fanrank').score, 200000);
    const h = (await api('GET', `/api/rankings?type=hosts&period=${period}`, { token: fan.token })).body;
    assert.ok(h.items.find((x) => x.displayName === 'hostrank').score > 0);
  }
});
