#!/usr/bin/env node
/**
 * Nolkan koin DAN diamond semua akun (mis. membersihkan data uji sebelum peluncuran), kecuali akun yang dikecualikan.
 *
 * Jalankan di server (BACKUP DULU):
 *   bash ~/ngedate/backend/scripts/backup.sh
 *   cd ~/ngedate/backend && node scripts/reset-balances.js --except 100005          # hanya ringkasan, tidak mengubah apa pun
 *   cd ~/ngedate/backend && node scripts/reset-balances.js --except 100005 --yes    # benar-benar menolkan
 *
 * --except boleh lebih dari satu ID, dipisah koma: --except 100005,100003
 * Setiap pengurangan dicatat di riwayat saldo (ledger) dengan alasan 'admin_reset', jadi tetap bisa ditelusuri.
 * Pengajuan penarikan yang masih menunggu dan koin chat yang masih ditahan TIDAK diubah; jumlahnya ditampilkan di ringkasan.
 */
const db = require('../src/db');

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
};
const yes = process.argv.includes('--yes');
const except = String(arg('--except') || '')
  .split(',')
  .map((x) => Number(x.trim()))
  .filter((x) => Number.isSafeInteger(x) && x > 0);
const num = (n) => Number(n).toLocaleString('id-ID');

async function main() {
  if (!except.length) console.log('Catatan: tidak ada akun yang dikecualikan (pakai --except 100005 bila perlu).');
  if (except.length) {
    const { rows } = await db.query(`SELECT id, display_name, role, coins, diamonds FROM users WHERE id = ANY($1::bigint[])`, [except]);
    for (const id of except) {
      const u = rows.find((r) => Number(r.id) === id);
      console.log(u ? `Dikecualikan: ${id} ${u.display_name} (${u.role}) — koin ${num(u.coins)}, diamond ${num(u.diamonds)}` : `PERINGATAN: akun ${id} tidak ditemukan`);
    }
    if (rows.length !== except.length) {
      console.log('Batal: periksa lagi ID yang dikecualikan.');
      return;
    }
  }
  const { rows: s } = await db.query(
    `SELECT COUNT(*) FILTER (WHERE coins > 0)::int AS c_users, COALESCE(SUM(coins), 0)::bigint AS coins,
            COUNT(*) FILTER (WHERE diamonds > 0)::int AS d_users, COALESCE(SUM(diamonds), 0)::bigint AS diamonds
     FROM users WHERE NOT (id = ANY($1::bigint[]))`,
    [except]
  );
  const { rows: w } = await db.query(`SELECT COUNT(*)::int AS n, COALESCE(SUM(diamonds), 0)::bigint AS d FROM withdrawals WHERE status = 'pending'`);
  const { rows: h } = await db.query(`SELECT COUNT(*)::int AS n, COALESCE(SUM(price), 0)::bigint AS c FROM messages WHERE payment_status = 'held'`);
  console.log(`Akan dinolkan: koin ${num(s[0].coins)} dari ${s[0].c_users} akun, diamond ${num(s[0].diamonds)} dari ${s[0].d_users} akun.`);
  console.log(`Tidak diubah: ${w[0].n} pengajuan penarikan menunggu (${num(w[0].d)} diamond), ${h[0].n} pesan chat dengan koin ditahan (${num(h[0].c)} koin, kembali ke pengguna bila host tidak membalas).`);
  if (!yes) {
    console.log('\nBelum ada yang diubah. Jalankan lagi dengan --yes untuk menolkan.');
    return;
  }
  const done = await db.tx(async (client) => {
    const { rows } = await client.query(
      `SELECT id, coins, diamonds FROM users WHERE NOT (id = ANY($1::bigint[])) AND (coins > 0 OR diamonds > 0) ORDER BY id FOR UPDATE`,
      [except]
    );
    for (const u of rows) {
      if (Number(u.coins) > 0) {
        await client.query(`INSERT INTO ledger (user_id, currency, amount, balance_after, reason, ref_type, note) VALUES ($1, 'coin', $2, 0, 'admin_reset', 'admin', 'Reset saldo data uji')`, [u.id, -Number(u.coins)]);
      }
      if (Number(u.diamonds) > 0) {
        await client.query(`INSERT INTO ledger (user_id, currency, amount, balance_after, reason, ref_type, note) VALUES ($1, 'diamond', $2, 0, 'admin_reset', 'admin', 'Reset saldo data uji')`, [u.id, -Number(u.diamonds)]);
      }
    }
    await client.query(`UPDATE users SET coins = 0, diamonds = 0 WHERE NOT (id = ANY($1::bigint[])) AND (coins > 0 OR diamonds > 0)`, [except]);
    return rows.length;
  });
  console.log(`\nSelesai: saldo ${done} akun dinolkan.`);
}

main()
  .catch((e) => {
    console.error('Gagal:', e.message);
    process.exitCode = 1;
  })
  .finally(() => db.pool.end());
