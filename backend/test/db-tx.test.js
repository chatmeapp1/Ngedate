/**
 * db.tx: query paralel pada satu client di dalam transaksi diantrekan (tanpa peringatan pg), hasil tetap benar,
 * dan rollback bekerja bila salah satu gagal.
 * PERINGATAN: database di DATABASE_URL akan DIKOSONGKAN.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';
if (!process.env.DATABASE_URL || !/test/.test(process.env.DATABASE_URL)) {
  throw new Error('Set DATABASE_URL ke database khusus test (nama mengandung "test")');
}

const db = require('../src/db');

before(async () => {
  await db.query(`DROP TABLE IF EXISTS tx_probe; CREATE TABLE tx_probe (n int)`);
});
after(async () => {
  await db.query(`DROP TABLE IF EXISTS tx_probe`);
  await db.pool.end();
});

test('Promise.all di dalam transaksi: berurutan, tanpa peringatan, hasil benar', async () => {
  const warnings = [];
  const onWarn = (w) => warnings.push(w.message);
  process.on('warning', onWarn);
  const out = await db.tx(async (client) => {
    const [a, b, c] = await Promise.all([client.query(`SELECT 1 AS v`), client.query(`SELECT 2 AS v`), client.query(`INSERT INTO tx_probe (n) VALUES (7) RETURNING n`)]);
    return [a.rows[0].v, b.rows[0].v, c.rows[0].n];
  });
  await new Promise((r) => setImmediate(r));
  process.off('warning', onWarn);
  assert.deepEqual(out, [1, 2, 7]);
  assert.deepEqual(warnings.filter((m) => /already executing/.test(m)), []);
  assert.equal((await db.query(`SELECT count(*)::int AS c FROM tx_probe`)).rows[0].c, 1);
});

test('rollback membatalkan semua bila salah satu query paralel gagal', async () => {
  await assert.rejects(
    db.tx(async (client) => {
      await Promise.all([client.query(`INSERT INTO tx_probe (n) VALUES (8)`), client.query(`SELECT * FROM tabel_tidak_ada`)]);
    })
  );
  assert.equal((await db.query(`SELECT count(*)::int AS c FROM tx_probe WHERE n = 8`)).rows[0].c, 0);
});
