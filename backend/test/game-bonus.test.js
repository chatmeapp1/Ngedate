/**
 * Bonus beruntung game live.
 * PERINGATAN: database di DATABASE_URL akan DIKOSONGKAN.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';
if (!process.env.DATABASE_URL || !/test/.test(process.env.DATABASE_URL)) {
  throw new Error('Set DATABASE_URL ke database khusus test (nama mengandung "test")');
}

const db = require('../src/db');
const { migrate } = require('../src/migrate');
const gameBonus = require('../src/services/gameBonus');

let n = 0;
async function user(role = 'user') {
  n++;
  const { rows } = await db.query(`INSERT INTO users (username, password_hash, display_name, role) VALUES ($1, 'x', $1, $2) RETURNING id`, [`gb${n}`, role]);
  return Number(rows[0].id);
}
const coinsOf = async (id) => Number((await db.query(`SELECT coins FROM users WHERE id = $1`, [id])).rows[0].coins);
const spin = (id, cost, win) => db.query(`INSERT INTO candy_spins (user_id, bet, cost, win, result) VALUES ($1, $2, $2, $3, '{}')`, [id, cost, win]);

before(async () => {
  await db.query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
  await migrate();
});
after(async () => {
  await db.pool.end();
});

test('bonus beruntung: kemenangan di bawah 20% dinaikkan ke 30%, tidak dobel, host tidak dapat, batas harian', async () => {
  const u = await user();
  // belum mencapai taruhan minimal
  await spin(u, 40000, 0);
  assert.equal(await gameBonus.check(u, { force: true }), 0);
  // 600.000 taruhan, menang 20.000 -> bonus sampai 30% = 180.000 - 20.000 = 160.000
  await spin(u, 560000, 20000);
  assert.equal(await gameBonus.check(u, { force: true }), 160000);
  assert.equal(await coinsOf(u), 160000);
  // tidak dobel
  assert.equal(await gameBonus.check(u, { force: true }), 0);
  // masih di atas 20%: tidak ada bonus
  await spin(u, 200000, 0); // taruhan 800.000, menang 180.000 (22,5%)
  assert.equal(await gameBonus.check(u, { force: true }), 0);
  // turun di bawah 20%: dinaikkan lagi ke 30%
  await spin(u, 200000, 0); // taruhan 1.000.000, menang 180.000 (18%) -> 300.000 - 180.000 = 120.000
  assert.equal(await gameBonus.check(u, { force: true }), 120000);
  // batas harian (bawaan 500.000): total bonus 280.000, sisa 220.000
  await spin(u, 5000000, 0);
  assert.equal(await gameBonus.check(u, { force: true }), 220000);
  assert.equal(await gameBonus.check(u, { force: true }), 0);

  // taruhan ronde yang belum keluar hasilnya tidak dihitung; host tidak dapat bonus
  const h = await user('host');
  await spin(h, 600000, 0);
  assert.equal(await gameBonus.check(h, { force: true }), 0);
  const p = await user();
  const { rows: r } = await db.query(`INSERT INTO park_rounds (bet_until, ends_at) VALUES (now() + interval '1 minute', now() + interval '2 minute') RETURNING id`);
  await db.query(`INSERT INTO park_bets (round_id, user_id, slot, amount) VALUES ($1, $2, 0, 600000)`, [r[0].id, p]);
  assert.equal(await gameBonus.check(p, { force: true }), 0);
  await db.query(`UPDATE park_rounds SET settled = true, result = 1 WHERE id = $1`, [r[0].id]);
  assert.equal(await gameBonus.check(p, { force: true }), 180000);

  // dimatikan di pengaturan
  const { updateSettings } = require('../src/services/settings');
  await updateSettings({ game_bonus_enabled: 0 });
  const q = await user();
  await spin(q, 600000, 0);
  assert.equal(await gameBonus.check(q, { force: true }), 0);
});
