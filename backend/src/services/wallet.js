const { ApiError } = require('../lib/errors');

/**
 * Semua fungsi di sini WAJIB dipanggil di dalam transaksi (client dari db.tx).
 * Baris user dikunci dengan SELECT ... FOR UPDATE sehingga dua permintaan
 * bersamaan tidak bisa memakai saldo yang sama dua kali.
 */

async function lockUsers(client, ids) {
  // Kunci selalu berurutan berdasarkan id untuk menghindari deadlock
  const unique = [...new Set(ids.map(Number))].sort((a, b) => a - b);
  const { rows } = await client.query(
    `SELECT id, coins, diamonds FROM users WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE`,
    [unique]
  );
  const map = new Map(rows.map((r) => [Number(r.id), { coins: Number(r.coins), diamonds: Number(r.diamonds) }]));
  return map;
}

async function change(client, userId, currency, amount, reason, ref = {}) {
  if (!Number.isSafeInteger(amount) || amount === 0) return null;
  const column = currency === 'coin' ? 'coins' : 'diamonds';
  const { rows } = await client.query(
    `UPDATE users SET ${column} = ${column} + $2, updated_at = now()
     WHERE id = $1 AND ${column} + $2 >= 0
     RETURNING ${column} AS balance`,
    [userId, amount]
  );
  if (!rows.length) {
    throw new ApiError(402, 'INSUFFICIENT_COINS', 'Koin tidak cukup');
  }
  const balance = Number(rows[0].balance);
  await client.query(
    `INSERT INTO ledger (user_id, currency, amount, balance_after, reason, ref_type, ref_id, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [userId, currency, amount, balance, reason, ref.type || null, ref.id || null, ref.note || null]
  );
  return balance;
}

const debitCoins = (client, userId, amount, reason, ref) => change(client, userId, 'coin', -amount, reason, ref);
const creditCoins = (client, userId, amount, reason, ref) => change(client, userId, 'coin', amount, reason, ref);
const creditDiamonds = (client, userId, amount, reason, ref) => change(client, userId, 'diamond', amount, reason, ref);
const debitDiamonds = (client, userId, amount, reason, ref) => change(client, userId, 'diamond', -amount, reason, ref);

async function recordPlatform(client, amount, source, ref = {}) {
  if (amount <= 0) return;
  await client.query(
    `INSERT INTO platform_earnings (amount, source, ref_type, ref_id) VALUES ($1, $2, $3, $4)`,
    [amount, source, ref.type || null, ref.id || null]
  );
}

// Bagi koin: bagian host dibulatkan ke bawah, sisanya untuk platform
function split(amount, hostShare) {
  const host = Math.floor(amount * Number(hostShare));
  return { host, platform: amount - host };
}

/**
 * Catat komisi agency. Bila agency ini sub-agency (punya induk aktif), induk menerima sub_agency_rate (bawaan 2%)
 * DARI komisi ini (dipotong dari bagian sub-agency, bukan dari host atau app). Pecahan kecil dikumpulkan di parent_frac
 * supaya komisi kecil (mis. 2% dari 3 diamond) tidak hilang karena pembulatan.
 */
async function creditAgency(client, agency, hostId, amount, source, ref) {
  if (!(amount > 0)) return;
  let parentCut = 0;
  if (agency.parent_id) {
    const { rows: pr } = await client.query(
      `SELECT p.id, (SELECT value FROM settings WHERE key = 'sub_agency_rate') AS rate
       FROM agencies p WHERE p.id = $1 AND p.active`,
      [agency.parent_id]
    );
    if (pr[0]) {
      const raw = pr[0].rate == null ? 0.02 : Number(pr[0].rate);
      const rate = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 0.5) : 0.02;
      if (rate > 0) {
        const { rows: fr } = await client.query(
          `UPDATE agencies SET parent_frac = parent_frac + $2 WHERE id = $1 RETURNING parent_frac`,
          [agency.id, amount * rate]
        );
        parentCut = Math.min(amount, Math.floor(Number(fr[0].parent_frac)));
        if (parentCut > 0) {
          await client.query(`UPDATE agencies SET parent_frac = parent_frac - $2 WHERE id = $1`, [agency.id, parentCut]);
          await client.query(
            `INSERT INTO agency_earnings (agency_id, host_id, amount, source, ref_type, ref_id, sub_agency_id) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [pr[0].id, hostId, parentCut, source, ref.type || null, ref.id || null, agency.id]
          );
          await client.query(`UPDATE agencies SET earnings_total = earnings_total + $2, balance = balance + $2 WHERE id = $1`, [pr[0].id, parentCut]);
        }
      }
    }
  }
  const own = amount - parentCut;
  if (own > 0) {
    await client.query(
      `INSERT INTO agency_earnings (agency_id, host_id, amount, source, ref_type, ref_id) VALUES ($1, $2, $3, $4, $5, $6)`,
      [agency.id, hostId, own, source, ref.type || null, ref.id || null]
    );
    await client.query(`UPDATE agencies SET earnings_total = earnings_total + $2, balance = balance + $2 WHERE id = $1`, [agency.id, own]);
  }
}

/**
 * Bagi koin ke host, agency host (jika ada), dan platform.
 *   host_share      = bagian host BERSIH (mis. 0.3)
 *   komisi agency   = persen dari PENGHASILAN HOST (mis. 0.1), dibayar dari bagian platform, bukan dari host
 *   -> chat 100 koin: host 30, agency 3 (10% dari 30), platform 67
 * Host tanpa agency: host 30%, platform 70%.
 */
async function payHost(client, hostId, total, settings, source, ref, opts = {}) {
  // opts.share / opts.multiplier: gift memakai gift_host_share x pengali gift (mis. 0,1 x 2)
  const share = opts.share ?? Number(settings.host_share);
  const host = Math.min(total, Math.floor(total * share * (opts.multiplier || 1)));
  const { rows } = await client.query(
    `SELECT a.id, a.commission_rate, a.parent_id FROM users u JOIN agencies a ON a.id = u.agency_id
     WHERE u.id = $1 AND a.active`,
    [hostId]
  );
  const agency = rows[0];
  // Komisi agency = persen dari penghasilan host; tidak boleh melebihi sisa setelah bagian host (platform tidak boleh minus)
  const agencyCut = agency ? Math.min(total - host, Math.floor(host * Number(agency.commission_rate))) : 0;
  const platform = total - host - agencyCut;

  await creditDiamonds(client, hostId, host, `${source}_income`, ref);
  if (agencyCut > 0) await creditAgency(client, agency, hostId, agencyCut, source, ref);
  await recordPlatform(client, platform, source, ref);
  return { host, agency: agencyCut, platform };
}

/**
 * Lucky Box: host menerima `hostDiamonds` (bagian dari harga gift yang keluar), padahal pengguna hanya membayar `paid` koin.
 * Komisi agency dari penghasilan host; bagian platform = sisa dari yang dibayar pengguna (tidak dicatat bila negatif).
 */
async function payHostValue(client, hostId, paid, hostDiamonds, source, ref) {
  const { rows } = await client.query(
    `SELECT a.id, a.commission_rate, a.parent_id FROM users u JOIN agencies a ON a.id = u.agency_id WHERE u.id = $1 AND a.active`,
    [hostId]
  );
  const agency = rows[0];
  const agencyCut = agency ? Math.floor(hostDiamonds * Number(agency.commission_rate)) : 0;
  await creditDiamonds(client, hostId, hostDiamonds, `${source}_income`, ref);
  if (agencyCut > 0) await creditAgency(client, agency, hostId, agencyCut, source, ref);
  await recordPlatform(client, Math.max(0, paid - hostDiamonds - agencyCut), source, ref);
  return { host: hostDiamonds, agency: agencyCut };
}

async function balances(client, userId) {
  const { rows } = await client.query(`SELECT coins, diamonds FROM users WHERE id = $1`, [userId]);
  return rows.length ? { coins: Number(rows[0].coins), diamonds: Number(rows[0].diamonds) } : null;
}

module.exports = { lockUsers, debitCoins, creditCoins, creditDiamonds, debitDiamonds, recordPlatform, split, payHost, payHostValue, balances };
