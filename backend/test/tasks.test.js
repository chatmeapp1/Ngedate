/**
 * Tugas host: pemula (momen, foto) dan harian (check-in, sukai).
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

const diamonds = async (u) => Number((await db.query(`SELECT diamonds FROM users WHERE id = $1`, [u.id])).rows[0].diamonds);
const list = async (u) => (await api('GET', '/api/tasks', { token: u.token })).body;
const task = (l, k) => l.tasks.find((t) => t.key === k);

test('hanya host; daftar tugas dengan progres awal', async () => {
  const user = await register('penggunatugas');
  assert.equal((await api('GET', '/api/tasks', { token: user.token })).status, 403);
  const host = await makeHost('hosttugas');
  const l = await list(host);
  assert.deepEqual(l.tasks.map((t) => [t.key, t.group, t.state]), [
    ['moment', 'beginner', 'todo'],
    ['photos', 'beginner', 'todo'],
    ['checkin', 'daily', 'claimable'],
    ['like', 'daily', 'todo'],
    [task(l, l.tasks[4].key).key, 'weekly', 'todo'],
  ]);
  assert.deepEqual([task(l, 'moment').reward, task(l, 'photos').reward, task(l, 'checkin').reward, task(l, 'like').reward], [100, 600, 10, 20]);
  assert.ok(l.resetIn > 0 && l.resetIn <= 86400);
  assert.equal(task(l, 'like').target, 50);
  assert.equal((await api('GET', '/api/tasks')).status, 401);
});

test('check-in harian: klaim sekali sehari, diamond masuk', async () => {
  const host = await makeHost('hostcheckintugas');
  const r = await api('POST', '/api/tasks/checkin/claim', { token: host.token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.reward, 10);
  assert.equal(await diamonds(host), 10);
  assert.equal(task(r.body, 'checkin').state, 'done');
  assert.equal((await api('POST', '/api/tasks/checkin/claim', { token: host.token })).status, 409);
  assert.equal(await diamonds(host), 10);
  // besok: tugas harian terbuka lagi
  await db.query(`UPDATE host_task_claims SET period = to_char((now() AT TIME ZONE 'Asia/Jakarta')::date - 1, 'YYYY-MM-DD') WHERE host_id = $1`, [host.id]);
  assert.equal(task(await list(host), 'checkin').state, 'claimable');
  assert.equal((await api('POST', '/api/tasks/checkin/claim', { token: host.token })).status, 200);
  assert.equal(await diamonds(host), 20);
  assert.equal((await api('POST', '/api/tasks/tidakada/claim', { token: host.token })).status, 404);
});

test('tugas pemula: momen berfoto lolos review dan 3 foto album lolos review', async () => {
  const host = await makeHost('hostpemula');
  assert.equal((await api('POST', '/api/tasks/moment/claim', { token: host.token })).status, 400, 'belum selesai');

  // momen berfoto masih menunggu -> belum; setelah disetujui -> bisa klaim
  const { rows: m } = await db.query(`INSERT INTO moments (host_id, body, image_url, status) VALUES ($1, 'a', 'http://x/m.jpg', 'pending') RETURNING id`, [host.id]);
  assert.equal(task(await list(host), 'moment').state, 'todo');
  await A('POST', `/api/admin/moments/${m[0].id}/approve`);
  assert.equal(task(await list(host), 'moment').state, 'claimable');
  assert.equal((await api('POST', '/api/tasks/moment/claim', { token: host.token })).status, 200);
  assert.equal(await diamonds(host), 100);
  assert.equal((await api('POST', '/api/tasks/moment/claim', { token: host.token })).status, 409, 'sekali seumur akun');

  // foto album: 2 disetujui belum cukup, 3 baru bisa
  for (let i = 1; i <= 3; i++) {
    const { rows } = await db.query(`INSERT INTO user_photos (user_id, url, status) VALUES ($1, $2, 'pending') RETURNING id`, [host.id, `http://x/${i}.jpg`]);
    await A('POST', `/api/admin/photos/${rows[0].id}/approve`);
    const t = task(await list(host), 'photos');
    assert.equal(t.progress, i);
    assert.equal(t.state, i < 3 ? 'todo' : 'claimable');
  }
  assert.equal((await api('POST', '/api/tasks/photos/claim', { token: host.token })).status, 200);
  assert.equal(await diamonds(host), 700);
});

test('tugas harian sukai: target diatur admin; hanya menyukai pengguna yang dihitung', async () => {
  assert.equal((await A('PATCH', '/api/admin/settings', { task_like_target: 2, task_reward_like: 7 })).status, 200);
  const host = await makeHost('hostsukaitugas');
  const users = [];
  for (const n of ['sukaisatu', 'sukaidua', 'sukaitiga']) {
    const u = await register(n);
    await db.query(`UPDATE users SET gender = 'male', profile_completed = true WHERE id = $1`, [u.id]);
    users.push(u);
  }
  assert.equal((await api('POST', '/api/tasks/like/claim', { token: host.token })).status, 400);
  await api('POST', `/api/users/${users[0].id}/like`, { token: host.token });
  let t = task(await list(host), 'like');
  assert.deepEqual([t.progress, t.target, t.state, t.reward], [1, 2, 'todo', 7]);
  await api('POST', `/api/users/${users[0].id}/like`, { token: host.token }); // pengguna sama: tidak dihitung dua kali
  assert.equal(task(await list(host), 'like').progress, 1);
  await api('POST', `/api/users/${users[1].id}/like`, { token: host.token });
  assert.equal(task(await list(host), 'like').state, 'claimable');
  assert.equal((await api('POST', '/api/tasks/like/claim', { token: host.token })).status, 200);
  assert.equal(await diamonds(host), 7);
  // admin tidak bisa mengisi nilai tidak masuk akal
  assert.equal((await A('PATCH', '/api/admin/settings', { task_like_target: 0 })).status, 400);
  assert.equal((await A('PATCH', '/api/admin/settings', { task_reward_photos: -5 })).status, 400);
});

test('tugas mingguan: progres dari pendapatan minggu ini, klaim koin sekali, admin kelola', async () => {
  const host = await makeHost('hostmingguan');
  const l = await list(host);
  const w = l.tasks.find((t) => t.group === 'weekly');
  assert.equal(w.target, 100000);
  assert.equal(w.reward, 13000);
  assert.equal(w.currency, 'diamond');
  assert.ok(l.weeklyResetIn > 0 && l.weeklyResetIn <= 7 * 86400);
  assert.equal((await api('POST', `/api/tasks/${w.key}/claim`, { token: host.token })).status, 400);

  // Pendapatan 60rb dari gift + 50rb bonus gaji (bonus tidak dihitung)
  for (const [reason, amount] of [['gift_income', 60000], ['salary_reward', 50000]]) {
    await db.query(`UPDATE users SET diamonds = diamonds + $2 WHERE id = $1`, [host.id, amount]);
    await db.query(`INSERT INTO ledger (user_id, currency, amount, balance_after, reason) VALUES ($1, 'diamond', $2, 0, $3)`, [host.id, amount, reason]);
  }
  assert.equal(task(await list(host), w.key).progress, 60000);
  await db.query(`INSERT INTO ledger (user_id, currency, amount, balance_after, reason) VALUES ($1, 'diamond', 40000, 0, 'chat_income')`, [host.id]);
  assert.equal(task(await list(host), w.key).state, 'claimable');

  const r = await api('POST', `/api/tasks/${w.key}/claim`, { token: host.token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.reward, 13000);
  assert.equal(r.body.currency, 'diamond');
  assert.equal(Number((await db.query(`SELECT coins FROM users WHERE id = $1`, [host.id])).rows[0].coins), 0);
  assert.equal(await diamonds(host), 110000 + 13000); // 110rb dari pengaturan tes + 13rb hadiah
  assert.equal(task(r.body, w.key).state, 'done');
  assert.equal((await api('POST', `/api/tasks/${w.key}/claim`, { token: host.token })).status, 409);

  // Admin: tambah, ubah, nonaktifkan, hapus
  const c = await A('POST', '/api/admin/host-tasks', { title: 'Pendapatan 10 diamond', target: 10, rewardDiamond: 5, sortOrder: 2 });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  assert.equal((await A('GET', '/api/admin/host-tasks')).body.length, 2);
  assert.ok(task(await list(host), `week_${c.body.id}`));
  assert.equal((await A('PATCH', `/api/admin/host-tasks/${c.body.id}`, { active: false })).status, 200);
  assert.equal(task(await list(host), `week_${c.body.id}`), undefined);
  assert.equal((await A('POST', '/api/admin/host-tasks', { title: 'x', target: 0, rewardDiamond: 1 })).status, 400);
  assert.equal((await A('DELETE', `/api/admin/host-tasks/${c.body.id}`)).status, 200);
  assert.equal((await api('GET', '/api/admin/host-tasks', { token: host.token })).status, 403);
});

test('koreksi migrasi 063: hadiah mingguan yang dulu berupa koin diganti diamond sekali saja', async () => {
  const host = await makeHost('hostkoreksi');
  await db.query(`UPDATE users SET coins = 13000 WHERE id = $1`, [host.id]);
  await db.query(`INSERT INTO ledger (user_id, currency, amount, balance_after, reason) VALUES ($1, 'coin', 13000, 13000, 'weekly_task')`, [host.id]);
  const sql = require('fs').readFileSync(require('path').join(__dirname, '../migrations/063_weekly_task_diamond_fix.sql'), 'utf8');
  await db.query(sql);
  const row = async () => (await db.query(`SELECT coins, diamonds FROM users WHERE id = $1`, [host.id])).rows[0];
  assert.deepEqual([Number((await row()).coins), Number((await row()).diamonds)], [0, 13000]);
  await db.query(sql); // dijalankan ulang: tidak menggandakan
  assert.deepEqual([Number((await row()).coins), Number((await row()).diamonds)], [0, 13000]);
});

test('tugas harian kustom dari admin: syarat menit live & pendapatan hari ini, klaim sekali sehari', async () => {
  const host = await makeHost('hostharikustom');
  const mk = async (body) => (await A('POST', '/api/admin/host-tasks', body)).body;
  const live = await mk({ title: 'Live 30 menit', period: 'daily', metric: 'live_minutes', target: 30, rewardDiamond: 50 });
  const earn = await mk({ title: 'Pendapatan harian 1000', period: 'daily', metric: 'earnings', target: 1000, rewardDiamond: 20 });
  assert.equal(live.period, 'daily');
  assert.equal(live.metric, 'live_minutes');
  const key = `day_${live.id}`;

  let l = await list(host);
  assert.equal(task(l, key).group, 'daily');
  assert.equal(task(l, key).unit, 'menit');
  assert.equal(task(l, key).progress, 0);
  assert.equal((await api('POST', `/api/tasks/${key}/claim`, { token: host.token })).status, 400);

  // siaran 35 menit yang sudah selesai hari ini
  await db.query(`INSERT INTO live_streams (host_id, status, started_at, ended_at, title, public_id, secret_hash) VALUES ($1, 'ended', now() - interval '40 minutes', now() - interval '5 minutes', 't', $2, 'x')`, [host.id, 'tk' + host.id]);
  l = await list(host);
  assert.equal(task(l, key).progress, 30); // dibatasi target
  assert.equal(task(l, key).state, 'claimable');
  const r = await api('POST', `/api/tasks/${key}/claim`, { token: host.token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.reward, 50);
  assert.equal(r.body.currency, 'diamond');
  assert.equal(task(r.body, key).state, 'done');
  assert.equal((await api('POST', `/api/tasks/${key}/claim`, { token: host.token })).status, 409);

  // pendapatan hari ini (gift) memenuhi tugas pendapatan
  await db.query(`INSERT INTO ledger (user_id, currency, amount, balance_after, reason) VALUES ($1, 'diamond', 1500, 0, 'gift_income')`, [host.id]);
  assert.equal(task(await list(host), `day_${earn.id}`).state, 'claimable');
  // jenis syarat/periode asing ditolak -> pakai bawaan
  const odd = await mk({ title: 'Tugas aneh', period: 'yearly', metric: 'zzz', target: 5, rewardDiamond: 1 });
  assert.equal(odd.period, 'weekly');
  assert.equal(odd.metric, 'earnings');
});
