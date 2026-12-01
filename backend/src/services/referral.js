const crypto = require('crypto');
const db = require('../db');
const { getSettings } = require('./settings');
const wallet = require('./wallet');
const { notify } = require('./notifications');
const { ApiError, badRequest, forbidden } = require('../lib/errors');

/**
 * Kode undangan: pengguna biasa membagikan kodenya. Teman baru memasukkan kode (sekali) dan langsung mendapat koin sambutan.
 * Pengundang mendapat koin setelah temannya top up pertama (minimal referral_min_topup), maksimal referral_max_rewards kali.
 * Tidak berlaku untuk host (host memakai kode agency).
 */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // tanpa huruf/angka yang mirip (I, O, 0, 1)
const newCode = () => Array.from(crypto.randomBytes(7), (b) => ALPHABET[b % ALPHABET.length]).join('');

/** Kode milik pengguna (dibuat saat pertama diminta). */
async function codeOf(userId) {
  const { rows } = await db.query(`SELECT referral_code FROM users WHERE id = $1`, [userId]);
  if (rows[0] && rows[0].referral_code) return rows[0].referral_code;
  for (let i = 0; i < 8; i++) {
    const code = newCode();
    try {
      const r = await db.query(`UPDATE users SET referral_code = $2 WHERE id = $1 AND referral_code IS NULL RETURNING referral_code`, [userId, code]);
      if (r.rowCount) return r.rows[0].referral_code;
      return (await db.query(`SELECT referral_code FROM users WHERE id = $1`, [userId])).rows[0].referral_code;
    } catch (e) {
      if (e.code !== '23505') throw e; // bentrok kode: coba lagi
    }
  }
  throw new ApiError(500, 'CODE_FAILED', 'Gagal membuat kode undangan');
}

async function info(userId) {
  const st = await getSettings(db);
  const code = await codeOf(userId);
  const [{ rows: me }, { rows: inv }] = await Promise.all([
    db.query(`SELECT role, referred_by, topup_total, created_at, (SELECT display_name FROM users r WHERE r.id = users.referred_by) AS referrer FROM users WHERE id = $1`, [userId]),
    db.query(
      `SELECT COUNT(*)::int AS invited, COUNT(*) FILTER (WHERE referral_reward_paid_at IS NOT NULL)::int AS paid FROM users WHERE referred_by = $1`,
      [userId]
    ),
  ]);
  const { rows: earned } = await db.query(`SELECT COALESCE(SUM(amount), 0)::bigint AS n FROM ledger WHERE user_id = $1 AND reason = 'referral_reward'`, [userId]);
  const u = me[0];
  const ageDays = (Date.now() - new Date(u.created_at).getTime()) / 86400000;
  return {
    code,
    invited: inv[0].invited,
    toppedUp: inv[0].paid,
    earnedCoins: Number(earned[0].n),
    // teman yang mengundang saya (bila sudah memasukkan kode)
    referredBy: u.referred_by ? { name: u.referrer } : null,
    canRedeem: u.role === 'user' && !u.referred_by && Number(u.topup_total) === 0 && ageDays <= Number(st.referral_redeem_days),
    rewardReferee: Number(st.referral_reward_referee),
    rewardReferrer: Number(st.referral_reward_referrer),
    minTopup: Number(st.referral_min_topup),
    maxRewards: Number(st.referral_max_rewards),
    enabled: Number(st.referral_reward_referee) > 0 || Number(st.referral_reward_referrer) > 0,
  };
}

/** Teman baru memasukkan kode undangan: sekali per akun, hanya pengguna biasa yang belum pernah top up dan masih baru. */
async function redeem(userId, codeRaw) {
  const code = String(codeRaw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length < 4) throw badRequest('Kode undangan tidak valid');
  const out = await db.tx(async (client) => {
    const st = await getSettings(client);
    const { rows: me } = await client.query(`SELECT id, role, referred_by, topup_total, created_at, display_name FROM users WHERE id = $1 FOR UPDATE`, [userId]);
    const u = me[0];
    if (!u || u.role !== 'user') throw forbidden('Kode undangan hanya untuk pengguna biasa');
    if (u.referred_by) throw new ApiError(409, 'ALREADY_REDEEMED', 'Kamu sudah memakai kode undangan');
    if (Number(u.topup_total) > 0) throw new ApiError(409, 'TOO_LATE', 'Kode undangan hanya bisa dipakai sebelum top up pertama');
    if ((Date.now() - new Date(u.created_at).getTime()) / 86400000 > Number(st.referral_redeem_days)) throw new ApiError(409, 'TOO_LATE', `Kode undangan hanya bisa dipakai dalam ${st.referral_redeem_days} hari setelah mendaftar`);
    const { rows: ref } = await client.query(`SELECT id, role, status, display_name FROM users WHERE referral_code = $1`, [code]);
    if (!ref.length || ref[0].status !== 'active' || ref[0].role !== 'user') throw badRequest('Kode undangan tidak valid', 'INVALID_CODE');
    if (Number(ref[0].id) === userId) throw badRequest('Tidak bisa memakai kode sendiri', 'OWN_CODE');
    await client.query(`UPDATE users SET referred_by = $2, referred_at = now() WHERE id = $1`, [userId, ref[0].id]);
    const welcome = Math.max(0, Math.round(Number(st.referral_reward_referee) || 0));
    if (welcome > 0) await wallet.creditCoins(client, userId, welcome, 'referral_welcome', { type: 'referral', id: Number(ref[0].id) });
    return { referrerId: Number(ref[0].id), referrerName: ref[0].display_name, welcome, name: u.display_name };
  });
  if (out.welcome > 0) await notify(userId, 'topup', 'Bonus kode undangan', `Kamu mendapat ${out.welcome.toLocaleString('id-ID')} koin karena memakai kode undangan ${out.referrerName}.`);
  return { welcome: out.welcome, referrerName: out.referrerName };
}

/**
 * Dipanggil di dalam transaksi top up (admin) SEBELUM total top up bertambah: bila ini top up pertama teman yang diundang,
 * bayar pengundang. Mengembalikan { referrerId, coins } atau null.
 */
async function payReferrer(client, userId, amount, settings) {
  const { rows } = await client.query(`SELECT referred_by, topup_total, referral_reward_paid_at FROM users WHERE id = $1`, [userId]);
  const u = rows[0];
  if (!u || !u.referred_by || u.referral_reward_paid_at || Number(u.topup_total) > 0) return null;
  const reward = Math.max(0, Math.round(Number(settings.referral_reward_referrer) || 0));
  if (!reward || amount < Number(settings.referral_min_topup)) return null;
  const referrerId = Number(u.referred_by);
  // batas jumlah hadiah per pengundang
  const { rows: cnt } = await client.query(`SELECT COUNT(*)::int AS n FROM users WHERE referred_by = $1 AND referral_reward_paid_at IS NOT NULL`, [referrerId]);
  if (cnt[0].n >= Number(settings.referral_max_rewards)) return null;
  await client.query(`SELECT 1 FROM users WHERE id = $1 FOR UPDATE`, [referrerId]);
  await client.query(`UPDATE users SET referral_reward_paid_at = now() WHERE id = $1`, [userId]);
  await wallet.creditCoins(client, referrerId, reward, 'referral_reward', { type: 'referral', id: userId });
  return { referrerId, coins: reward };
}

module.exports = { codeOf, info, redeem, payReferrer };
