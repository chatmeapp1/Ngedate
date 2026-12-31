#!/usr/bin/env node
/**
 * Nolkan saldo & komisi SEMUA agency (data uji sebelum peluncuran). Agency, kode, login, host, dan sub-agency tetap ada.
 * Yang dinolkan: saldo, total komisi, sisa pecahan komisi induk, dan riwayat komisi (agency_earnings).
 * TIDAK diubah: riwayat penarikan agency dan rekening pembayaran.
 *
 * Jalankan di server, BACKUP DULU:
 *   bash ~/ngedate/backend/scripts/backup.sh
 *   cd ~/ngedate/backend && node scripts/agency-reset.js                       # hanya ringkasan
 *   cd ~/ngedate/backend && node scripts/agency-reset.js --yes RESET-AGENCY    # benar-benar menolkan
 */
const db = require('../src/db');

const i = process.argv.indexOf('--yes');
const confirmed = i >= 0 && process.argv[i + 1] === 'RESET-AGENCY';
const num = (n) => Number(n).toLocaleString('id-ID');

async function summary() {
  const { rows } = await db.query(
    `SELECT (SELECT COUNT(*) FROM agencies)::int AS n,
            (SELECT COALESCE(SUM(balance), 0) FROM agencies)::bigint AS bal,
            (SELECT COALESCE(SUM(earnings_total), 0) FROM agencies)::bigint AS tot,
            (SELECT COUNT(*) FROM agency_earnings)::int AS rows,
            (SELECT COUNT(*) FROM agency_withdrawals WHERE status = 'pending')::int AS pend`
  );
  return rows[0];
}

async function main() {
  const s = await summary();
  console.log(`Agency: ${num(s.n)} (tetap ada)`);
  console.log(`Dinolkan: saldo ${num(s.bal)} diamond, total komisi ${num(s.tot)} diamond, ${num(s.rows)} riwayat komisi dihapus`);
  if (s.pend) console.log(`PERHATIAN: ${s.pend} penarikan agency masih menunggu. Tolak dulu di panel admin bila itu data uji.`);
  if (!confirmed) {
    console.log('\nBelum ada yang diubah. Untuk benar-benar menolkan, jalankan lagi dengan:  --yes RESET-AGENCY');
    return;
  }
  await db.tx(async (client) => {
    await client.query(`DELETE FROM agency_earnings`);
    await client.query(`UPDATE agencies SET balance = 0, earnings_total = 0, parent_frac = 0`);
  });
  const a = await summary();
  console.log(`\nSelesai. Sisa: saldo ${num(a.bal)}, total komisi ${num(a.tot)}, riwayat komisi ${num(a.rows)}.`);
}

main()
  .catch((e) => {
    console.error('Gagal (tidak ada yang berubah):', e.message);
    process.exitCode = 1;
  })
  .finally(() => db.pool.end());
