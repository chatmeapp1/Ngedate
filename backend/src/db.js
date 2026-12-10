const { Pool, types } = require('pg');

// Kolom DATE dikembalikan apa adanya ("1998-07-25"), tanpa diubah ke zona waktu server
types.setTypeParser(1082, (value) => value);
const config = require('./config');

const pool = new Pool({
  connectionString: config.databaseUrl,
  ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
  max: Number(process.env.DB_POOL_MAX || 10),
});

// Koneksi menganggur diputus server (mis. Postgres di-restart oleh update otomatis): jangan matikan proses.
// Pool membuang koneksi yang putus dan membuat yang baru pada permintaan berikutnya.
pool.on('error', (err) => {
  console.error('[db] koneksi menganggur terputus:', err.code || '', err.message);
});

const query = (text, params) => pool.query(text, params);

/**
 * Jalankan fn di dalam satu transaksi. Kalau fn melempar error, semua dibatalkan.
 */
async function tx(fn) {
  const client = await pool.connect();
  // Satu koneksi hanya boleh menjalankan satu query sekaligus (pg@9 akan menolak). Kode yang memakai Promise.all pada
  // `client` di dalam transaksi tetap aman: query diantrekan dan dijalankan berurutan.
  const raw = client.query.bind(client);
  let chain = Promise.resolve();
  client.query = (...args) => {
    const p = chain.then(() => raw(...args));
    chain = p.then(() => {}, () => {});
    return p;
  };
  try {
    await raw('BEGIN');
    const result = await fn(client);
    await chain;
    await raw('COMMIT');
    return result;
  } catch (err) {
    await chain;
    await raw('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { pool, query, tx };
