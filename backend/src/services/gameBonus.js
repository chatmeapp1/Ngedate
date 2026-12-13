const db = require('../db');
const wallet = require('./wallet');
const realtime = require('../realtime');
const { getSettings } = require('./settings');

/**
 * Bonus beruntung untuk game di room live (Taman, Teen Patti, Luck 77, Lucky Gem, Slot 77, Sweet Candy).
 * Dihitung per pemain per hari (WIB), semua game digabung:
 *   taruhan  = semua taruhan yang hasilnya sudah keluar
 *   menang   = semua kemenangan + bonus yang sudah diberikan
 * Bila taruhan >= game_bonus_min_spent dan menang < game_bonus_trigger x taruhan, pemain diberi bonus sampai
 * kemenangannya = game_bonus_rate x taruhan (bawaan: dipicu di bawah 20%, dinaikkan ke 30%), paling banyak
 * game_bonus_max_day per hari. Pemain tetap tidak bisa untung dari bonus: paling banyak 30% kerugian kembali.
 */
const CHECK_GAP_MS = 4000;
const lastCheck = new Map();

const DAY_START = `(date_trunc('day', now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta')`;

async function todayStats(client, userId) {
  const { rows } = await client.query(
    `SELECT
       (SELECT COALESCE(SUM(cost), 0) FROM candy_spins WHERE user_id = $1 AND created_at >= ${DAY_START})
     + (SELECT COALESCE(SUM(cost), 0) FROM gem_spins WHERE user_id = $1 AND created_at >= ${DAY_START})
     + (SELECT COALESCE(SUM(bet), 0) FROM slots_spins WHERE user_id = $1 AND created_at >= ${DAY_START})
     + (SELECT COALESCE(SUM(b.amount), 0) FROM park_bets b JOIN park_rounds r ON r.id = b.round_id AND r.settled WHERE b.user_id = $1 AND b.created_at >= ${DAY_START})
     + (SELECT COALESCE(SUM(b.amount), 0) FROM patti_bets b JOIN patti_rounds r ON r.id = b.round_id AND r.settled WHERE b.user_id = $1 AND b.created_at >= ${DAY_START})
     + (SELECT COALESCE(SUM(b.amount), 0) FROM luck_bets b JOIN luck_rounds r ON r.id = b.round_id AND r.settled WHERE b.user_id = $1 AND b.created_at >= ${DAY_START})
       AS spent,
       (SELECT COALESCE(SUM(win), 0) FROM candy_spins WHERE user_id = $1 AND created_at >= ${DAY_START})
     + (SELECT COALESCE(SUM(win), 0) FROM gem_spins WHERE user_id = $1 AND created_at >= ${DAY_START})
     + (SELECT COALESCE(SUM(win), 0) FROM slots_spins WHERE user_id = $1 AND created_at >= ${DAY_START})
     + (SELECT COALESCE(SUM(b.payout), 0) FROM park_bets b JOIN park_rounds r ON r.id = b.round_id AND r.settled WHERE b.user_id = $1 AND b.created_at >= ${DAY_START})
     + (SELECT COALESCE(SUM(b.payout), 0) FROM patti_bets b JOIN patti_rounds r ON r.id = b.round_id AND r.settled WHERE b.user_id = $1 AND b.created_at >= ${DAY_START})
     + (SELECT COALESCE(SUM(b.payout), 0) FROM luck_bets b JOIN luck_rounds r ON r.id = b.round_id AND r.settled WHERE b.user_id = $1 AND b.created_at >= ${DAY_START})
       AS won,
       (SELECT COALESCE(SUM(amount), 0) FROM game_bonuses WHERE user_id = $1 AND created_at >= ${DAY_START}) AS bonus`,
    [userId]
  );
  const r = rows[0];
  return { spent: Number(r.spent), won: Number(r.won) + Number(r.bonus), bonus: Number(r.bonus) };
}

/** Hitung bonus yang perlu diberikan (0 bila tidak perlu). */
function bonusFor(st, s) {
  if (!Number(s.game_bonus_enabled)) return 0;
  const rate = Number(s.game_bonus_rate);
  const trigger = Number(s.game_bonus_trigger);
  if (st.spent < Number(s.game_bonus_min_spent) || st.won >= st.spent * trigger) return 0;
  const room = Math.max(0, Number(s.game_bonus_max_day) - st.bonus);
  return Math.max(0, Math.min(Math.floor(st.spent * rate - st.won), room));
}

/**
 * Periksa dan beri bonus bila perlu. Aman dipanggil berulang (dikunci per pemain).
 * force=false: dibatasi sekali per beberapa detik (dipanggil dari polling state game).
 */
async function check(userId, { force = false, notifyDelayMs = 0 } = {}) {
  const now = Date.now();
  if (!force && now - (lastCheck.get(userId) || 0) < CHECK_GAP_MS) return 0;
  lastCheck.set(userId, now);
  const amount = await db.tx(async (client) => {
    const s = await getSettings(client);
    if (!Number(s.game_bonus_enabled)) return 0;
    await wallet.lockUsers(client, [userId]); // kunci per pemain: dua pengecekan bersamaan tidak memberi bonus ganda
    const { rows: u } = await client.query(`SELECT role FROM users WHERE id = $1`, [userId]);
    if (!u.length || u[0].role !== 'user') return 0;
    const st = await todayStats(client, userId);
    const amt = bonusFor(st, s);
    if (amt <= 0) return 0;
    const { rows } = await client.query(`INSERT INTO game_bonuses (user_id, amount, spent, won) VALUES ($1, $2, $3, $4) RETURNING id`, [userId, amt, st.spent, st.won]);
    await wallet.creditCoins(client, userId, amt, 'game_bonus', { type: 'game_bonus', id: Number(rows[0].id) });
    return amt;
  });
  if (amount > 0) {
    // game putar (slot): tunggu animasi putaran selesai dulu baru bonus muncul
    const notify = async () => {
      realtime.emitTo(userId, 'game:bonus', { amount });
      realtime.emitTo(userId, 'wallet:update', await wallet.balances(db, userId));
    };
    if (notifyDelayMs > 0) setTimeout(() => notify().catch(() => {}), notifyDelayMs).unref();
    else await notify();
  }
  return amount;
}

/** Panggil tanpa menunggu (setelah taruhan / state game); kesalahan diabaikan. */
function poke(userId, opts) {
  // Di tes otomatis tidak dijalankan di belakang layar (saldo uji game lain jadi tidak pasti); check() diuji langsung
  if (process.env.NODE_ENV === 'test' && !process.env.GAME_BONUS_POKE) return;
  check(userId, opts).catch((e) => console.error('game bonus', e.message));
}

module.exports = { todayStats, bonusFor, check, poke };
