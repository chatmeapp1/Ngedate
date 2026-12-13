/**
 * Hari wangi / hari bau: pemilihan hari per pemain, undi ulang di hari wangi & hari bau, batas untung, kunci (jaminan menang).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';
const luck = require('../src/services/gameLuck');

const base = { game_luck_enabled: 1, game_luck_days: 3, game_luck_good_rtp: 1.2, game_luck_good_rolls: 2, game_luck_good_max_profit: 300000, game_luck_bad_rtp: 0.5, game_luck_bad_chance: 1 };
const fakeClient = (spent, won) => ({ query: async () => ({ rows: [{ spent, won }] }) });
const seq = (arr) => { let i = 0; return () => arr[Math.min(i++, arr.length - 1)]; };
const isWin = (x) => x > 0;

/** Cari satu waktu (hari) yang wangi dan satu yang bau untuk pemain ini. */
function findDays(userId) {
  const start = Date.UTC(2026, 11, 14, 5); // Senin siang WIB
  let good;
  let bad;
  for (let d = 0; d < 7; d++) {
    const t = start + d * 86400000;
    if (luck.isGoodDay(userId, base, t)) good ??= t;
    else bad ??= t;
  }
  return { good, bad };
}

test('tiap pemain dapat tepat N hari wangi per minggu, berbeda antar pemain/minggu', () => {
  const patterns = new Set();
  for (let u = 1; u <= 50; u++) {
    const d = luck.goodDays(u, 2900, 3);
    assert.equal(d.length, 3);
    assert.equal(new Set(d).size, 3);
    patterns.add(d.join());
    assert.deepEqual(luck.goodDays(u, 2900, 3), d); // tetap sama dalam minggu yang sama
  }
  assert.ok(patterns.size > 10);
  assert.equal(luck.goodDays(1, 2900, 0).length, 0);
  assert.equal(luck.goodDays(1, 2900, 7).length, 7);
  const { dow } = luck.wibDay(Date.UTC(2026, 11, 13, 18)); // Senin 01:00 WIB
  assert.equal(dow, 0);
});

test('hari wangi: zonk diundi ulang; berhenti bila sudah untung banyak', async () => {
  const { good } = findDays(7);
  let r = await luck.decide(fakeClient(100000, 20000), 7, base, seq([0, 0, 500]), isWin, { now: good });
  assert.equal(r, 500);
  r = await luck.decide(fakeClient(100000, 20000), 7, { ...base, game_luck_good_rolls: 1 }, seq([0, 0, 500]), isWin, { now: good });
  assert.equal(r, 0);
  r = await luck.decide(fakeClient(100000, 130000), 7, base, seq([0, 500]), isWin, { now: good }); // sudah 130%
  assert.equal(r, 0);
  r = await luck.decide(fakeClient(1000000, 1100000), 7, { ...base, game_luck_good_rtp: 3, game_luck_good_max_profit: 50000 }, seq([0, 500]), isWin, { now: good });
  assert.equal(r, 0);
});

test('hari bau: kemenangan diundi ulang bila kemenangan hari itu di atas batas', async () => {
  const { bad } = findDays(7);
  let r = await luck.decide(fakeClient(100000, 60000), 7, base, seq([500, 0]), isWin, { now: bad });
  assert.equal(r, 0);
  r = await luck.decide(fakeClient(100000, 30000), 7, base, seq([500, 0]), isWin, { now: bad }); // masih di bawah 50%
  assert.equal(r, 500);
  r = await luck.decide(fakeClient(100000, 60000), 7, { ...base, game_luck_bad_chance: 0 }, seq([500, 0]), isWin, { now: bad });
  assert.equal(r, 500);
  r = await luck.decide(fakeClient(100000, 20000), 7, base, seq([0, 500]), isWin, { now: bad }); // hari bau tidak membantu
  assert.equal(r, 0);
});

test('dikunci (jaminan menang) atau dimatikan: hasil pertama dipakai', async () => {
  const { good, bad } = findDays(9);
  assert.equal(await luck.decide(fakeClient(100000, 90000), 9, base, seq([500, 0]), isWin, { now: bad, lock: true }), 500);
  assert.equal(await luck.decide(fakeClient(100000, 0), 9, { ...base, game_luck_enabled: 0 }, seq([0, 500]), isWin, { now: good }), 0);
});

test('Lucky Gift: peluang naik di hari wangi, turun di hari bau; rata-rata seminggu dihitung', () => {
  const jackpot = require('../src/services/jackpot');
  const s = { ...base, jackpot_luck_enabled: 1, jackpot_luck_good: 140, jackpot_luck_bad: 70 };
  const { good, bad } = findDays(11);
  assert.equal(jackpot.dayFactor(11, s, good), 1.4);
  assert.equal(jackpot.dayFactor(11, s, bad), 0.7);
  assert.equal(jackpot.dayFactor(11, { ...s, jackpot_luck_enabled: 0 }, good), 1);
  assert.equal(jackpot.weekFactor(s), 1);
  assert.ok(Math.abs(jackpot.weekFactor({ ...s, jackpot_luck_good: 200 }) - (3 * 200 + 4 * 70) / 700) < 1e-9);
  const table = { ...s, jackpot_table: [[2, 20]], jackpot_max_win: 0, jackpot_pity: 0 };
  const N = 20000;
  const hi = jackpot.draw(table, 100, N, 0, null, 1.4).hits / N;
  const lo = jackpot.draw(table, 100, N, 0, null, 0.7).hits / N;
  assert.ok(hi > 0.25 && hi < 0.31, `wangi ${hi}`);
  assert.ok(lo > 0.11 && lo < 0.17, `bau ${lo}`);
});
