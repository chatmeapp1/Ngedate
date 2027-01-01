/**
 * Gaji pokok host: program admin, waktu online, target pendapatan, bayar otomatis.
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
  await db.query(`INSERT INTO settings (key, value) VALUES ('infra_agora_rp_per_min', '0'), ('infra_avg_viewers', '0')`);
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
const salary = require('../src/services/salary');
const wallet = require('../src/services/wallet');

const weekStart = async () => (await db.query(`SELECT date_trunc('week', now() AT TIME ZONE 'Asia/Jakarta')::date::text AS d`)).rows[0].d;
const setOnline = (u, offset, seconds) =>
  db.query(
    `INSERT INTO host_online_daily (host_id, day, seconds) VALUES ($1, ($2::date + $3::int), $4)
     ON CONFLICT (host_id, day) DO UPDATE SET seconds = EXCLUDED.seconds`,
    [u.id, weekStart_, offset, seconds]
  );
let weekStart_;
// Biaya Agora dimatikan untuk tes lain; tes khusus di bawah menyalakannya
const setInfra = (rate, viewers) => db.query(
  `INSERT INTO settings (key, value) VALUES ('infra_agora_rp_per_min', $1), ('infra_avg_viewers', $2)
   ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(rate), JSON.stringify(viewers)]);
const earn = (u, amount, reason = 'gift_income') =>
  db.tx((c) => wallet.creditDiamonds(c, u.id, amount, reason, { type: 'test', id: 1 }));
const mySalary = async (u) => (await api('GET', '/api/salary', { token: u.token })).body;

test('hanya host; belum ikut program = enrolled false; admin menambah host (peringatan risiko)', async () => {
  weekStart_ = await weekStart();
  const user = await register('penggunagaji');
  assert.equal((await api('GET', '/api/salary', { token: user.token })).status, 403);
  const host = await makeHost('hostgaji');
  assert.deepEqual(await mySalary(host), { enrolled: false });

  // bukan host / tidak ada
  assert.equal((await A('POST', '/api/admin/salary', { hostId: user.id })).status, 404);
  assert.equal((await A('POST', '/api/admin/salary', { hostId: 99999999 })).status, 404);
  assert.equal((await A('POST', '/api/admin/salary', { hostId: host.id, daysRequired: 9 })).status, 400);

  // gaji sangat besar dibanding target: berisiko rugi, perlu konfirmasi
  const big = await A('POST', '/api/admin/salary', { hostId: host.id, reward: 150000, incomeTarget: 70000 });
  assert.equal(big.status, 400);
  assert.equal(big.body.error.code, 'LOSS_RISK');
  const forced = await A('POST', '/api/admin/salary', { hostId: host.id, reward: 150000, incomeTarget: 70000, force: true });
  assert.equal(forced.status, 201);
  assert.equal((await A('POST', '/api/admin/salary', { hostId: host.id })).status, 400, 'tidak bisa didaftarkan dua kali');
  // perkiraan risiko terbuka untuk panel
  const rk = (await A('GET', '/api/admin/salary/risk?reward=150000&target=70000')).body;
  assert.equal(rk.risky, true);
  assert.ok(rk.chatOnly.lossRp > 0 && rk.giftOnly.lossRp < 0, 'lewat gift tetap untung');

  // atur ulang ke angka wajar (tanpa risiko) dan lihat status awal
  const ok = await A('PATCH', `/api/admin/salary/${host.id}`, { reward: 20000, incomeTarget: 70000 });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const st = await mySalary(host);
  assert.ok(st.dayEndsIn > 0 && st.dayEndsIn <= 86400, 'sisa detik sampai 00:00 WIB');
  assert.ok(st.weekEndsIn >= st.dayEndsIn);
  assert.deepEqual(
    [st.enrolled, st.minutesPerDay, st.daysRequired, st.incomeTarget, st.reward, st.todayMinutes, st.validDays, st.income, st.paid],
    [true, 120, 5, 70000, 20000, 0, 0, 0, false]
  );
  assert.ok((await db.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND type = 'salary'`, [host.id])).rows.length >= 1);
});

test('waktu online hanya dicatat untuk host program; hari valid = 120 menit penuh', async () => {
  const a = await makeHost('hostonlinea');
  const b = await makeHost('hostonlineb');
  await A('POST', '/api/admin/salary', { hostId: a.id, reward: 20000, incomeTarget: 70000 });
  const n = await salary.tick(30, [a.id, b.id]);
  assert.equal(n, 1, 'hanya host program yang dicatat');
  assert.equal((await db.query(`SELECT COUNT(*)::int AS n FROM host_online_daily WHERE host_id = $1`, [b.id])).rows[0].n, 0);
  await salary.tick(30, [a.id]);
  assert.equal(Number((await db.query(`SELECT seconds FROM host_online_daily WHERE host_id = $1`, [a.id])).rows[0].seconds), 60);

  await setOnline(a, 0, 7199); // kurang 1 detik: belum valid
  await setOnline(a, 1, 7200); // pas 120 menit: valid
  const st = await mySalary(a);
  assert.equal(st.validDays, 1);
});

test('bayar otomatis sekali per minggu setelah 5 hari valid + target pendapatan chat/gift', async () => {
  const host = await makeHost('hostbayar');
  await A('POST', '/api/admin/salary', { hostId: host.id, reward: 20000, incomeTarget: 70000 });
  const evalPaid = () => salary.evaluate(host.id);

  for (let i = 0; i < 4; i++) await setOnline(host, i, 7200);
  await earn(host, 70000);
  assert.equal(await evalPaid(), 0, 'baru 4 hari valid');

  await setOnline(host, 4, 7200);
  assert.equal((await mySalary(host)).paid, true, 'GET status juga membayar otomatis bila syarat terpenuhi');
  assert.equal(await diamonds(host), 70000 + 20000);
  assert.equal(await evalPaid(), 0, 'tidak dibayar dua kali dalam minggu yang sama');
  assert.equal((await db.query(`SELECT COUNT(*)::int AS n FROM host_salary_payouts WHERE host_id = $1`, [host.id])).rows[0].n, 1);
  assert.ok((await db.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND title ILIKE 'Gaji pokok diterima'`, [host.id])).rows.length === 1);
  assert.equal(await salary.sweep() >= 0, true);
});

test('target pendapatan belum tercapai = belum dibayar; gift saja tanpa hari valid tidak cukup; uang gaji tidak dihitung sebagai pendapatan', async () => {
  const host = await makeHost('hosttarget');
  await A('POST', '/api/admin/salary', { hostId: host.id, reward: 20000, incomeTarget: 70000 });
  for (let i = 0; i < 5; i++) await setOnline(host, i, 9000);
  await earn(host, 69999);
  assert.equal(await salary.evaluate(host.id), 0, 'target kurang 1');
  // pendapatan dari kartu gratis (dibayar app) tidak dihitung
  await earn(host, 500, 'free_card_income');
  assert.equal(await salary.evaluate(host.id), 0);
  await earn(host, 1, 'chat_income');
  assert.equal(await salary.evaluate(host.id), 20000);

  const other = await makeHost('hostgiftsaja');
  await A('POST', '/api/admin/salary', { hostId: other.id, reward: 20000, incomeTarget: 70000 });
  await earn(other, 100000);
  assert.equal(await salary.evaluate(other.id), 0, 'tanpa hari online valid belum dibayar');
});

test('admin menghapus host dari program; daftar admin menampilkan progres', async () => {
  const host = await makeHost('hostkeluar');
  await A('POST', '/api/admin/salary', { hostId: host.id, reward: 20000, incomeTarget: 70000 });
  const list = (await A('GET', '/api/admin/salary')).body;
  const row = list.find((r) => r.hostId === host.id);
  assert.ok(row && row.active && row.reward === 20000);
  assert.equal((await A('DELETE', `/api/admin/salary/${host.id}`)).status, 200);
  assert.deepEqual(await mySalary(host), { enrolled: false });
  assert.equal((await A('DELETE', `/api/admin/salary/${host.id}`)).status, 404);
  assert.equal(await salary.evaluate(host.id), 0);
  assert.equal((await api('POST', '/api/admin/salary', { token: host.token, body: { hostId: host.id } })).status, 403);
  // bisa didaftarkan lagi
  assert.equal((await A('POST', '/api/admin/salary', { hostId: host.id, reward: 20000, incomeTarget: 70000 })).status, 201);
});

test('penghasilan sebelum didaftarkan tidak dihitung; penarikan sesudahnya tidak mengurangi progres', async () => {
  const host = await makeHost('hostwd');
  // 70.000 diamond didapat SEBELUM didaftarkan ke gaji pokok
  await earn(host, 70000);
  await A('POST', '/api/admin/salary', { hostId: host.id, reward: 20000, incomeTarget: 70000 });
  assert.equal((await mySalary(host)).income, 0, 'penghasilan sebelum didaftarkan tidak dihitung');

  // setelah didaftarkan: dapat 70.000 -> progres penuh
  await earn(host, 70000);
  assert.equal((await mySalary(host)).income, 70000);

  // lalu ditarik 100.000: progres yang sudah selesai TIDAK berkurang
  await db.tx(async (c) => {
    await wallet.debitDiamonds(c, host.id, 100000, 'withdraw_hold', { type: 'test', id: 1 });
    await c.query(
      `INSERT INTO withdrawals (user_id, diamonds, currency, diamonds_per_usd, usd_idr, gross, fee, net, kind, provider, account_number, status)
       VALUES ($1, 100000, 'IDR', 6667, 17000, 255000, 0, 255000, 'bank', 'BCA', '123', 'paid')`,
      [host.id]
    );
  });
  assert.equal((await mySalary(host)).income, 70000, 'penarikan tidak mengurangi progres');

  // keluar lalu didaftarkan lagi: penghasilan lama tidak ikut
  await A('DELETE', `/api/admin/salary/${host.id}`);
  await A('POST', '/api/admin/salary', { hostId: host.id, reward: 20000, incomeTarget: 70000 });
  assert.equal((await mySalary(host)).income, 0);
});

test('target tercapai lalu langsung ditarik: gaji tetap dibayar setelah hari valid terpenuhi', async () => {
  const host = await makeHost('hostwdbayar');
  await A('POST', '/api/admin/salary', { hostId: host.id, reward: 20000, incomeTarget: 70000 });
  for (let i = 0; i < 5; i++) await setOnline(host, i, 7200);
  await earn(host, 70000);
  // semua diamond ditarik sebelum diperiksa
  await db.tx((c) => wallet.debitDiamonds(c, host.id, 70000, 'withdraw_hold', { type: 'test', id: 2 }));
  assert.equal(await diamonds(host), 0);
  assert.equal(await salary.evaluate(host.id), 20000, 'target yang sudah tercapai tidak hilang karena ditarik');
  assert.equal(await diamonds(host), 20000);
});

test('gaji pokok wajib live: waktu hanya dihitung saat siaran live (tidak terputus); pengaturan 0 kembali ke online di app', async () => {
  const live = await makeHost('hostlivegaji');
  const idle = await makeHost('hostidlegaji');
  await A('POST', '/api/admin/salary', { hostId: live.id, reward: 20000, incomeTarget: 70000 });
  await A('POST', '/api/admin/salary', { hostId: idle.id, reward: 20000, incomeTarget: 70000 });
  assert.equal((await mySalary(live)).basis, 'live', 'bawaan: hitung dari live');

  // belum siaran: tidak dihitung
  assert.deepEqual(await salary.countedHostIds(), []);
  assert.equal(await salary.tick(30), 0);

  // siaran live aktif: dihitung; terputus: tidak dihitung
  await db.query(`INSERT INTO live_streams (host_id, public_id, secret_hash, status, started_at) VALUES ($1, 'aaaaaaaaaaaaaaaa', 'x', 'live', now())`, [live.id]);
  assert.deepEqual(await salary.countedHostIds(), [live.id]);
  assert.equal(await salary.tick(30), 1);
  assert.equal(Number((await db.query(`SELECT seconds FROM host_online_daily WHERE host_id = $1 ORDER BY day DESC LIMIT 1`, [live.id])).rows[0].seconds) >= 30, true);
  await db.query(`UPDATE live_streams SET disconnected_at = now() WHERE host_id = $1`, [live.id]);
  assert.deepEqual(await salary.countedHostIds(), [], 'terputus tidak dihitung');
  await db.query(`UPDATE live_streams SET status = 'ended', ended_at = now() WHERE host_id = $1`, [live.id]);
  assert.deepEqual(await salary.countedHostIds(), []);

  // pengaturan 0: jalur lama (online di app) dipakai
  assert.equal((await A('PATCH', '/api/admin/settings', { salary_require_live: 0 })).status, 200);
  assert.equal((await mySalary(live)).basis, 'online');
  assert.deepEqual((await salary.countedHostIds()).filter((id) => id === live.id), [], 'tidak online di app');
  assert.equal((await A('PATCH', '/api/admin/settings', { salary_require_live: 5 })).status, 400);
  await A('PATCH', '/api/admin/settings', { salary_require_live: 1 });
});

test('level A/S/SS: daftar level, host masuk level, naik/turun tiap Senin berdasarkan target minggu lalu', async () => {
  const lv = (await A('GET', '/api/admin/salary-levels')).body;
  assert.deepEqual(lv.map((l) => [l.code, l.minutesPerDay, l.daysRequired, l.incomeTarget, l.reward]), [
    ['A', 180, 5, 30000, 50000],
    ['S', 120, 5, 100000, 150000],
    ['SS', 120, 5, 200000, 250000],
  ]);

  const host = await makeHost('hostlevel');
  const reg = await A('POST', '/api/admin/salary', { hostId: host.id, level: 'A', force: true });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  assert.equal(reg.body.level, 'A');
  assert.equal(reg.body.reward, 50000);
  assert.equal(reg.body.incomeTarget, 30000);
  assert.equal((await A('POST', '/api/admin/salary', { hostId: host.id, level: 'ZZ' })).status, 400);

  // jam evaluasi dicek terpisah di bawah; di sini pakai Selasa siang supaya tes tidak bergantung jam CI
  const ANYTIME = new Date('2026-12-15T05:00:00Z');
  const hid = Number(host.id);
  const setLevelWeek = (offsetDays) =>
    db.query(
      `UPDATE host_salary SET enrolled_at = now() - interval '30 days', level_week = (date_trunc('week', now() AT TIME ZONE 'Asia/Jakarta')::date - $2::int) WHERE host_id = $1`,
      [hid, offsetDays]
    );
  const earnLastWeek = async (amount) => {
    await db.query(`DELETE FROM ledger WHERE user_id = $1 AND reason IN ('chat_income', 'gift_income')`, [hid]);
    await db.tx((c) => wallet.creditDiamonds(c, hid, amount, 'gift_income', { type: 'test', id: 1 }));
    await db.query(`UPDATE ledger SET created_at = (date_trunc('week', now() AT TIME ZONE 'Asia/Jakarta') - interval '2 days') AT TIME ZONE 'Asia/Jakarta' WHERE user_id = $1 AND reason = 'gift_income'`, [hid]);
  };
  const row = async () => (await db.query(`SELECT level, minutes_per_day, days_required, income_target, reward FROM host_salary WHERE host_id = $1`, [hid])).rows[0];

  // baru didaftarkan minggu ini: belum dievaluasi
  assert.equal(await salary.rollLevels({ now: ANYTIME }), 0);
  assert.equal((await row()).level, 'A');

  // A mencapai target (30.000) -> S, memakai angka S
  await setLevelWeek(7);
  await earnLastWeek(35000);
  assert.equal(await salary.rollLevels({ now: ANYTIME }), 1);
  assert.deepEqual(await row(), { level: 'S', minutes_per_day: 120, days_required: 5, income_target: 100000, reward: 150000 });
  assert.equal(await salary.rollLevels({ now: ANYTIME }), 0, 'sekali per minggu (idempoten)');
  const notes = (await api('GET', '/api/notifications', { token: host.token })).body;
  assert.ok(notes.some((n) => /Naik ke level S/.test(n.title)));
  const st = await mySalary(host);
  assert.equal(st.level, 'S');
  assert.equal(st.upLevel, 'SS');
  assert.equal(st.downLevel, 'A');

  // S mencapai target (100.000) -> SS
  await setLevelWeek(7);
  await earnLastWeek(120000);
  assert.equal(await salary.rollLevels({ now: ANYTIME }), 1);
  assert.equal((await row()).level, 'SS');

  // SS mencapai target lagi -> tetap SS
  await setLevelWeek(7);
  await earnLastWeek(250000);
  assert.equal(await salary.rollLevels({ now: ANYTIME }), 0);
  assert.equal((await row()).level, 'SS');

  // SS tidak capai target (200.000) -> S; S tidak capai -> A; A tidak capai -> tetap A
  await setLevelWeek(7);
  await earnLastWeek(50000);
  assert.equal(await salary.rollLevels({ now: ANYTIME }), 1);
  assert.equal((await row()).level, 'S');
  await setLevelWeek(7);
  await earnLastWeek(50000);
  assert.equal(await salary.rollLevels({ now: ANYTIME }), 1);
  assert.deepEqual(await row(), { level: 'A', minutes_per_day: 180, days_required: 5, income_target: 30000, reward: 50000 });
  await setLevelWeek(7);
  await earnLastWeek(100);
  assert.equal(await salary.rollLevels({ now: ANYTIME }), 0);
  assert.equal((await row()).level, 'A');
  const log = (await db.query(`SELECT from_level, to_level, reason FROM salary_level_log WHERE host_id = $1 AND reason <> 'admin' ORDER BY id`, [hid])).rows;
  assert.deepEqual(log.map((l) => l.from_level + '>' + l.to_level + ':' + l.reason), ['A>S:up', 'S>SS:up', 'SS>SS:stay', 'SS>S:down', 'S>A:down', 'A>A:stay']);

  // admin mengubah angka level: host di level itu ikut berubah
  const edit = await A('PATCH', '/api/admin/salary-levels/A', { reward: 60000, force: true });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  assert.equal((await row()).reward, 60000);
  assert.equal((await A('PATCH', '/api/admin/salary-levels/XX', { reward: 1 })).status, 404);
});

test('pengaman gaji pokok menghitung biaya Agora: penonton banyak = lebih berisiko; kartu margin menampilkan biaya', async () => {
  const minutes = 180 * 5; // level A
  await setInfra(68, 3);
  const withInfra = await salary.risk(50000, 30000, minutes);
  assert.equal(withInfra.infraRp, Math.round(minutes * 4 * 68));
  await setInfra(68, 10);
  const more = await salary.risk(50000, 30000, minutes);
  assert.equal(more.infraRp, Math.round(minutes * 11 * 68));
  assert.ok(more.chatOnly.lossRp > withInfra.chatOnly.lossRp);
  await setInfra(0, 0);
  const none = await salary.risk(50000, 30000, minutes);
  assert.equal(none.infraRp, 0);
  assert.ok(none.chatOnly.lossRp < withInfra.chatOnly.lossRp);
  await setInfra(68, 3);
  const m = (await A('GET', '/api/admin/margin')).body;
  assert.equal(m.infra.agoraRpPerHostHour, 68 * 60 * 4);
  assert.equal(m.infra.serverRpMonth, 1500000);
  assert.equal((await A('PATCH', '/api/admin/settings', { infra_avg_viewers: -1 })).status, 400);
  // LiveKit otomatis = 1: tidak pakai Agora lagi, biaya Agora tidak dihitung
  const cfg = require('../src/config');
  cfg.livekitApiKey = 'k'; cfg.livekitUrl = 'wss://lk.test';
  const lk = await salary.risk(50000, 30000, minutes);
  assert.equal(lk.infraRp, 0);
  assert.equal((await A('GET', '/api/admin/margin')).body.infra.agoraRpPerHostHour, 0);
  cfg.livekitApiKey = ''; cfg.livekitUrl = '';
  await setInfra(0, 0);
});

test('Level gaji dievaluasi mulai Senin 01.00 WIB, bukan 00.00', () => {
  // 2026-12-14 adalah Senin. WIB = UTC+7
  assert.equal(salary.rollTime(new Date('2026-12-13T17:00:00Z')), false, 'Senin 00.00 WIB');
  assert.equal(salary.rollTime(new Date('2026-12-13T17:59:59Z')), false, 'Senin 00.59 WIB');
  assert.equal(salary.rollTime(new Date('2026-12-13T18:00:00Z')), true, 'Senin 01.00 WIB');
  assert.equal(salary.rollTime(new Date('2026-12-13T16:59:00Z')), true, 'Minggu 23.59 WIB (masih minggu lalu, tidak ada yang dievaluasi)');
  assert.equal(salary.rollTime(new Date('2026-12-15T17:30:00Z')), true, 'Rabu 00.30 WIB (susulan bila server mati)');
});
