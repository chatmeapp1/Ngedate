/**
 * Lucky Box: undian gift acak, host menerima bagian dari harga gift yang keluar, batas harian, pengaman persen host.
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
const lucky = require('../src/services/lucky');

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

const setSetting = (body) => api('PATCH', '/api/admin/settings', { token: admin, body });

test('peluang dihitung dari bobot; admin menolak pengaturan yang membuat persen host melebihi batas', async () => {
  const g1 = (await db.query(`INSERT INTO gifts (name, price, icon) VALUES ('Mawar', 1000, '🌹') RETURNING id`)).rows[0].id;
  const g2 = (await db.query(`INSERT INTO gifts (name, price, icon) VALUES ('Teh', 2000, '🍵') RETURNING id`)).rows[0].id;
  const g3 = (await db.query(`INSERT INTO gifts (name, price, icon) VALUES ('Istana', 1000000, '🏰') RETURNING id`)).rows[0].id;
  // gift baru bobot 0: tidak ikut
  assert.equal((await lucky.stats()).status, 'empty');

  assert.equal((await api('PATCH', `/api/admin/gifts/${g1}`, { token: admin, body: { luckyWeight: 70 } })).status, 200);
  assert.equal((await api('PATCH', `/api/admin/gifts/${g2}`, { token: admin, body: { luckyWeight: 30 } })).status, 200);
  const st = await lucky.stats();
  assert.equal(st.gifts.length, 2);
  assert.equal(Math.round(st.gifts[0].chance * 100), 70);
  // rata-rata nilai = 0.7*1000 + 0.3*2000 = 1300; host 10% = 130 diamond = 13% dari harga kotak 1000
  assert.equal(st.expectedValue, 1300);
  assert.equal(st.hostPercent, 13);
  assert.equal(st.status, 'ok');

  // gift mahal dengan bobot besar membuat persen host melonjak: ditolak, dan bobotnya tidak berubah
  const bad = await api('PATCH', `/api/admin/gifts/${g3}`, { token: admin, body: { luckyWeight: 50 } });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error.message, /melebihi batas/);
  assert.equal(Number((await db.query(`SELECT lucky_weight FROM gifts WHERE id = $1`, [g3])).rows[0].lucky_weight), 0);
  // bobot sangat kecil masih diterima
  assert.equal((await api('PATCH', `/api/admin/gifts/${g3}`, { token: admin, body: { luckyWeight: 0.001 } })).status, 200);
  assert.ok((await lucky.stats()).hostPercent < 35);
  // ambang pengaturan divalidasi
  assert.equal((await setSetting({ lucky_daily_limit: -1 })).status, 400);
});

test('undian mengikuti bobot (pengacak aman)', async () => {
  const counts = new Map();
  for (let i = 0; i < 3000; i++) {
    const p = await lucky.pick();
    counts.set(p.gift.name, (counts.get(p.gift.name) || 0) + 1);
  }
  const mawar = counts.get('Mawar') / 3000;
  assert.ok(mawar > 0.64 && mawar < 0.76, `Mawar ${mawar}`);
  assert.ok((counts.get('Istana') || 0) < 5, 'gift super mahal sangat jarang');
});

test('buka kotak di chat: koin dipotong sebesar harga kotak, host menerima bagian harga gift yang keluar, pesan gift terkirim', async () => {
  const host = await register('hostluck');
  await api('PATCH', `/api/admin/users/${host.id}/role`, { token: admin, body: { role: 'host' } });
  await db.query(`UPDATE users SET host_status = 'approved', profile_completed = true, gender = 'female', verified = true WHERE id = $1`, [host.id]);
  const user = await register('userluck');
  await db.query(`UPDATE users SET coins = 10000 WHERE id = $1`, [user.id]);
  const conv = await api('POST', '/api/conversations', { token: user.token, body: { hostId: host.id } });
  assert.equal(conv.status, 200, JSON.stringify(conv.body));
  const cid = conv.body.id;

  const cfg = (await api('GET', '/api/lucky', { token: user.token })).body;
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.price, 1000);
  assert.equal(cfg.remainingToday, null, 'bawaan tanpa batas harian');
  assert.ok(cfg.gifts.length >= 2);
  assert.ok(Math.abs(cfg.gifts.reduce((a, g) => a + g.chancePercent, 0) - 100) < 0.01, 'peluang berjumlah 100%');

  const r = await api('POST', `/api/conversations/${cid}/lucky`, { token: user.token });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.message.type, 'gift');
  const prize = (await db.query(`SELECT price, host_multiplier FROM gifts WHERE id = $1`, [r.body.prizeGiftId])).rows[0];
  const expectHost = Math.min(Number(prize.price), Math.floor(Number(prize.price) * 0.1 * Number(prize.host_multiplier)));
  const u = (await db.query(`SELECT coins FROM users WHERE id = $1`, [user.id])).rows[0];
  assert.equal(Number(u.coins), 9000, 'hanya harga kotak yang dipotong');
  const h = (await db.query(`SELECT diamonds FROM users WHERE id = $1`, [host.id])).rows[0];
  assert.equal(Number(h.diamonds), expectHost);
  const spin = (await db.query(`SELECT paid_coins, prize_value, host_diamonds, context FROM lucky_spins WHERE user_id = $1`, [user.id])).rows[0];
  assert.equal(Number(spin.paid_coins), 1000);
  assert.equal(Number(spin.prize_value), Number(prize.price));
  assert.equal(Number(spin.host_diamonds), expectHost);
  assert.equal(spin.context, 'chat');
  const led = (await db.query(`SELECT reason FROM ledger WHERE user_id = $1 AND reason = 'lucky_box'`, [user.id])).rows;
  assert.equal(led.length, 1);

  // bawaan tanpa batas: bukaan berikutnya lolos
  assert.equal((await api('POST', `/api/conversations/${cid}/lucky`, { token: user.token })).status, 201);
  await db.query(`DELETE FROM lucky_spins WHERE user_id = $1`, [user.id]);
  await db.query(`UPDATE users SET coins = 8000 WHERE id = $1`, [user.id]);
  // batas harian: setel 2, bukaan ke-3 ditolak
  assert.equal((await setSetting({ lucky_daily_limit: 2 })).status, 200);
  assert.equal((await api('POST', `/api/conversations/${cid}/lucky`, { token: user.token })).status, 201);
  assert.equal((await api('POST', `/api/conversations/${cid}/lucky`, { token: user.token })).status, 201);
  const third = await api('POST', `/api/conversations/${cid}/lucky`, { token: user.token });
  assert.equal(third.status, 429);
  assert.equal(third.body.error.code, 'LUCKY_LIMIT');
  assert.equal(Number((await db.query(`SELECT coins FROM users WHERE id = $1`, [user.id])).rows[0].coins), 6000, 'tidak dipotong saat ditolak');
  assert.equal((await api('GET', '/api/lucky', { token: user.token })).body.remainingToday, 0);

  // saldo kurang
  await setSetting({ lucky_daily_limit: 0 });
  await db.query(`UPDATE users SET coins = 500 WHERE id = $1`, [user.id]);
  assert.equal((await api('POST', `/api/conversations/${cid}/lucky`, { token: user.token })).status, 402);

  // host tidak bisa membuka kotak untuk dirinya sendiri / pengguna lain tidak bisa memakai percakapan orang
  const other = await register('otherluck');
  assert.equal((await api('POST', `/api/conversations/${cid}/lucky`, { token: other.token })).status, 404);
});

test('buka kotak di live: gift acak terkirim ke host, tercatat di siaran', async () => {
  const host = (await db.query(`SELECT id FROM users WHERE username = 'hostluck'`)).rows[0];
  const hostTok = (await api('POST', '/api/auth/login', { body: { login: 'hostluck', password: 'rahasia123' } })).body.accessToken;
  const fan = await register('fanluck');
  await db.query(`UPDATE users SET coins = 5000 WHERE id = $1`, [fan.id]);
  const a = await api('POST', '/api/live/start', { token: hostTok, body: {} });
  assert.equal(a.status, 201, JSON.stringify(a.body));
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now() WHERE id = $1`, [a.body.id]);
  const before = Number((await db.query(`SELECT diamonds FROM users WHERE id = $1`, [host.id])).rows[0].diamonds);
  const r = await api('POST', `/api/live/${a.body.id}/lucky`, { token: fan.token });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.coins, 4000);
  const after = Number((await db.query(`SELECT diamonds FROM users WHERE id = $1`, [host.id])).rows[0].diamonds);
  assert.equal(after - before, r.body.hostIncome);
  const ls = (await db.query(`SELECT gift_coins, gift_diamonds FROM live_streams WHERE id = $1`, [a.body.id])).rows[0];
  assert.equal(Number(ls.gift_coins), 1000);
  assert.equal(Number(ls.gift_diamonds), r.body.hostIncome);
  const sp = (await db.query(`SELECT context FROM lucky_spins WHERE user_id = $1`, [fan.id])).rows[0];
  assert.equal(sp.context, 'live');
  // ucapan selamat Lucky Box di obrolan live; baris "mengirim" gift yang keluar disembunyikan
  const chat = (await api('GET', `/api/live/${a.body.id}`, { token: fan.token })).body.chat;
  const box = chat.find((m) => m.boxInfo);
  assert.ok(box, 'ada baris ucapan Lucky Box');
  assert.match(box.body, /^Selamat! fanluck mendapatkan .+ x1 senilai \d+ dari Lucky Box untuk host!$/);
  assert.equal(chat.filter((m) => m.gift && !m.quiet).length, 0);
  // penonton melihat nilai gift (koin) tanpa diamond host; host melihat diamond yang ia terima
  assert.equal(box.boxInfo.hostIncome, undefined);
  assert.equal(box.boxInfo.value > 0, true);
  const hostChat = (await api('GET', `/api/live/${a.body.id}`, { token: hostTok })).body.chat.find((m) => m.boxInfo);
  assert.equal(hostChat.boxInfo.hostIncome, r.body.hostIncome);
});

test('kotak mati saat pengaturan tidak aman atau tidak ada gift yang ikut', async () => {
  const user = (await api('POST', '/api/auth/login', { body: { login: 'userluck', password: 'rahasia123' } })).body.accessToken;
  // harga kotak diturunkan sehingga persen host melebihi batas: kotak tidak tersedia
  assert.equal((await setSetting({ lucky_box_price: 100 })).status, 200);
  const cfg = (await api('GET', '/api/lucky', { token: user })).body;
  assert.equal(cfg.enabled, false);
  const conv = (await api('POST', '/api/conversations', { token: user, body: { hostId: (await db.query(`SELECT id FROM users WHERE username = 'hostluck'`)).rows[0].id } })).body;
  const r = await api('POST', `/api/conversations/${conv.id}/lucky`, { token: user });
  assert.equal(r.status, 503);
  assert.equal(r.body.error.code, 'LUCKY_UNAVAILABLE');
  await setSetting({ lucky_box_price: 1000 });
});

test('buka kotak beruntun (combo) di live: tiap kotak dibayar, ucapan digabung satu baris, berhenti saat koin habis', async () => {
  const hostTok = (await api('POST', '/api/auth/login', { body: { login: 'hostluck', password: 'rahasia123' } })).body.accessToken;
  const fan = await register('fancombo');
  await db.query(`UPDATE users SET coins = 3500 WHERE id = $1`, [fan.id]);
  await setSetting({ lucky_daily_limit: 0 });
  const live = (await db.query(`SELECT id FROM live_streams WHERE status = 'live' ORDER BY id DESC LIMIT 1`)).rows[0];
  const r = await api('POST', `/api/live/${live.id}/lucky`, { token: fan.token, body: { count: 5 } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  // harga kotak 1000, koin 3500: hanya 3 kotak terbuka, sisanya dibatalkan
  assert.equal(r.body.opened, 3);
  assert.equal(r.body.requested, 5);
  assert.equal(r.body.stopped.code, 'INSUFFICIENT_COINS');
  assert.equal(r.body.coins, 500);
  assert.equal(r.body.prizes.length, 3);
  assert.equal((await db.query(`SELECT COUNT(*)::int AS n FROM lucky_spins WHERE user_id = $1`, [fan.id])).rows[0].n, 3);
  const chat = (await api('GET', `/api/live/${live.id}`, { token: fan.token })).body.chat.filter((m) => m.boxInfo && m.user.id === fan.id);
  assert.equal(chat.length, 1, 'satu baris ucapan untuk combo');
  assert.equal(chat[0].boxInfo.boxes, 3);
  assert.equal(chat[0].boxInfo.items.reduce((a, it) => a + it.count, 0), 3);
  assert.match(chat[0].body, /^Selamat! fancombo membuka 3 Lucky Box dan mendapatkan .+ senilai \d+ untuk host!$/);
  // jumlah di luar batas ditolak; koin tidak cukup untuk kotak pertama -> galat
  assert.equal((await api('POST', `/api/live/${live.id}/lucky`, { token: fan.token, body: { count: 100 } })).status, 400);
  assert.equal((await api('POST', `/api/live/${live.id}/lucky`, { token: fan.token, body: { count: 2 } })).status, 402);
});

test('batas harian tidak bisa dilewati dengan membuka kotak bersamaan di beberapa chat; gift khusus VIP tidak ikut diundi', async () => {
  const buyer = await register('paralel');
  await db.query(`UPDATE users SET coins = 100000 WHERE id = $1`, [buyer.id]);
  const convs = [];
  for (let i = 0; i < 4; i++) {
    const h = await register('hostpar' + i);
    await db.query(`UPDATE users SET role = 'host', host_status = 'approved', profile_completed = true, gender = 'female', verified = true WHERE id = $1`, [h.id]);
    await db.query(`INSERT INTO host_profiles (user_id, chat_price) VALUES ($1, 0) ON CONFLICT DO NOTHING`, [h.id]);
    convs.push((await api('POST', '/api/conversations', { token: buyer.token, body: { hostId: h.id } })).body.id);
  }
  await setSetting({ lucky_daily_limit: 1 });
  const rs = await Promise.all(convs.map((cid) => api('POST', `/api/conversations/${cid}/lucky`, { token: buyer.token })));
  assert.equal(rs.filter((r) => r.status === 201).length, 1, rs.map((r) => r.status).join(','));
  assert.equal(rs.filter((r) => r.status === 429).length, 3);
  assert.equal((await db.query(`SELECT COUNT(*)::int AS n FROM lucky_spins WHERE user_id = $1`, [buyer.id])).rows[0].n, 1);

  // gift khusus VIP dengan bobot besar: tidak pernah keluar dan tidak tampil di daftar peluang
  await setSetting({ lucky_daily_limit: 0 });
  const vip = (await db.query(`INSERT INTO gifts (name, price, icon, lucky_weight, vip_min) VALUES ('Mahkota VIP', 1000, '👑', 100000, 3) RETURNING id`)).rows[0].id;
  const cfg = (await api('GET', '/api/lucky', { token: buyer.token })).body;
  assert.ok(!cfg.gifts.some((g) => g.id === Number(vip)));
  for (let i = 0; i < 5; i++) {
    const r = await api('POST', `/api/conversations/${convs[0]}/lucky`, { token: buyer.token });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.notEqual(r.body.prizeGiftId, Number(vip));
  }
  await db.query(`DELETE FROM gifts WHERE id = $1`, [vip]);
});
