#!/usr/bin/env node
/**
 * Reset data uji sebelum peluncuran. AKUN TETAP ADA (profil, foto, verifikasi, agency, pengikut, pengaturan).
 * Yang dinolkan / dihapus:
 *   - koin, diamond, stok koin seller, dan total top up (level & VIP pengguna kembali 0) semua akun
 *   - riwayat saldo (ledger): level host (penghasilan 7 hari) dan ranking ikut kembali 0
 *   - semua chat & pesan (termasuk pesan gift di DM dan buka media berbayar)
 *   - log gift live (dinding "hadiah yang diterima" host kembali kosong)
 *   - catatan pendapatan app dari transaksi uji (platform_earnings)
 * TIDAK diubah: saldo & komisi agency, riwayat penarikan, gaji pokok, momen, notifikasi, check-in, riwayat live & game, pesanan top up.
 *
 * Jalankan di server, BACKUP DULU:
 *   bash ~/ngedate/backend/scripts/backup.sh
 *   cd ~/ngedate/backend && node scripts/launch-reset.js                       # hanya ringkasan, tidak mengubah apa pun
 *   cd ~/ngedate/backend && node scripts/launch-reset.js --yes RESET-LAUNCH    # benar-benar menghapus
 *
 * Opsional: --except 100005,100003  (akun yang saldonya TIDAK dinolkan; chat & riwayatnya tetap ikut terhapus)
 */
const db = require('../src/db');

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
};
const confirmed = arg('--yes') === 'RESET-LAUNCH';
const except = String(arg('--except') || '')
  .split(',')
  .map((x) => Number(x.trim()))
  .filter((x) => Number.isSafeInteger(x) && x > 0);
const num = (n) => Number(n).toLocaleString('id-ID');

async function summary(q = db) {
  const one = async (sql, p = []) => (await q.query(sql, p)).rows[0];
  const u = await one(
    `SELECT COUNT(*)::int AS users,
            COALESCE(SUM(coins), 0)::bigint AS coins, COALESCE(SUM(diamonds), 0)::bigint AS diamonds,
            COALESCE(SUM(seller_coins), 0)::bigint AS seller, COUNT(*) FILTER (WHERE topup_total > 0)::int AS leveled
     FROM users WHERE NOT (id = ANY($1::bigint[]))`,
    [except]
  );
  const c = await one(`SELECT (SELECT COUNT(*) FROM conversations)::int AS conv, (SELECT COUNT(*) FROM messages)::int AS msg`);
  const l = await one(`SELECT (SELECT COUNT(*) FROM ledger)::int AS ledger, (SELECT COUNT(*) FROM live_gift_log)::int AS live, (SELECT COUNT(*) FROM platform_earnings)::int AS plat`);
  const w = await one(`SELECT COUNT(*)::int AS n, COALESCE(SUM(diamonds), 0)::bigint AS d FROM withdrawals WHERE status = 'pending'`);
  return { u, c, l, w };
}

async function main() {
  if (except.length) {
    const { rows } = await db.query(`SELECT id, display_name FROM users WHERE id = ANY($1::bigint[])`, [except]);
    if (rows.length !== except.length) {
      console.log('Batal: ada ID di --except yang tidak ditemukan.');
      return;
    }
    console.log('Saldo tidak dinolkan untuk: ' + rows.map((r) => `${r.id} ${r.display_name}`).join(', '));
  }
  const s = await summary();
  console.log(`Akun: ${num(s.u.users)} (tetap ada)`);
  console.log(`Dinolkan: koin ${num(s.u.coins)}, diamond ${num(s.u.diamonds)}, stok koin seller ${num(s.u.seller)}, level/VIP dari top up pada ${num(s.u.leveled)} akun`);
  console.log(`Dihapus: ${num(s.c.conv)} chat (${num(s.c.msg)} pesan), ${num(s.l.live)} gift live, ${num(s.l.ledger)} riwayat saldo, ${num(s.l.plat)} catatan pendapatan app`);
  if (s.w.n) console.log(`PERHATIAN: ${s.w.n} pengajuan penarikan masih menunggu (${num(s.w.d)} diamond). Proses/tolak dulu di panel admin bila itu data uji.`);
  if (!confirmed) {
    console.log('\nBelum ada yang diubah. Untuk benar-benar menghapus, jalankan lagi dengan:  --yes RESET-LAUNCH');
    return;
  }
  await db.tx(async (client) => {
    // laporan tetap disimpan, hanya lepas tautan ke chat/pesan yang dihapus
    await client.query(`UPDATE reports SET conversation_id = NULL, message_id = NULL WHERE conversation_id IS NOT NULL OR message_id IS NOT NULL`);
    await client.query(`DELETE FROM conversations`); // pesan & buka media ikut terhapus (ON DELETE CASCADE)
    await client.query(`DELETE FROM live_gift_log`);
    await client.query(`DELETE FROM ledger`);
    await client.query(`DELETE FROM platform_earnings`);
    await client.query(
      `UPDATE users SET coins = 0, diamonds = 0, seller_coins = 0, topup_total = 0 WHERE NOT (id = ANY($1::bigint[]))`,
      [except]
    );
  });
  const a = await summary();
  console.log(`\nSelesai. Sisa: koin ${num(a.u.coins)}, diamond ${num(a.u.diamonds)}, chat ${num(a.c.conv)}, gift live ${num(a.l.live)}, riwayat saldo ${num(a.l.ledger)}.`);
}

main()
  .catch((e) => {
    console.error('Gagal (tidak ada yang berubah):', e.message);
    process.exitCode = 1;
  })
  .finally(() => db.pool.end());
