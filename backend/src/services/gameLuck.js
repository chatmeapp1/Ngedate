const crypto = require('crypto');
const config = require('../config');

/**
 * Hari wangi / hari bau untuk game slot (Lucky Gem, Slot 77, Sweet Candy).
 * Tiap pemain mendapat `game_luck_days` hari wangi acak per minggu (Senin–Minggu, WIB), berbeda tiap pemain dan tiap minggu.
 * Hasil tetap berasal dari mesin game (simbol/grid asli); yang diatur hanya berapa kali putaran boleh diundi ulang.
 */
const DAY_MS = 86400000;
const WIB_MS = 7 * 3600000;

/** Nomor hari (WIB) sejak epoch dan posisi dalam minggu (0 = Senin). */
function wibDay(now = Date.now()) {
  const day = Math.floor((now + WIB_MS) / DAY_MS);
  return { day, week: Math.floor((day + 3) / 7), dow: (day + 3) % 7 }; // 1970-01-01 = Kamis
}

/** Hari wangi pemain pada minggu tertentu: `count` hari berbeda (0-6), diambil dari HMAC rahasia server. */
function goodDays(userId, week, count) {
  const n = Math.max(0, Math.min(7, Math.round(Number(count) || 0)));
  const h = crypto.createHmac('sha256', String(config.jwtSecret)).update(`luckday:${userId}:${week}`).digest();
  const days = [0, 1, 2, 3, 4, 5, 6];
  for (let i = 6; i > 0; i--) {
    const j = h[i] % (i + 1);
    [days[i], days[j]] = [days[j], days[i]];
  }
  return days.slice(0, n).sort();
}

function isGoodDay(userId, settings, now = Date.now()) {
  const { week, dow } = wibDay(now);
  return goodDays(userId, week, settings.game_luck_days).includes(dow);
}

/** Total taruhan & kemenangan pemain hari ini (WIB) di ketiga game slot. */
async function todayStats(client, userId) {
  const since = `(date_trunc('day', now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta')`;
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(cost), 0)::bigint AS spent, COALESCE(SUM(win), 0)::bigint AS won FROM (
       SELECT cost, win FROM gem_spins WHERE user_id = $1 AND created_at >= ${since}
       UNION ALL SELECT bet AS cost, win FROM slots_spins WHERE user_id = $1 AND created_at >= ${since}
       UNION ALL SELECT cost, win FROM candy_spins WHERE user_id = $1 AND created_at >= ${since}
     ) t`,
    [userId]
  );
  return { spent: Number(rows[0].spent), won: Number(rows[0].won) };
}

/**
 * Undi hasil putaran dengan pola hari wangi/bau.
 * roll(): hasil mesin game; isWin(r): apakah hasil dihitung menang. `lock`: jangan diubah (mis. jaminan menang setelah zonk beruntun).
 */
async function decide(client, userId, settings, roll, isWin, { lock = false, random = Math.random, now } = {}) {
  let r = roll();
  if (lock || !Number(settings.game_luck_enabled)) return r;
  const { spent, won } = await todayStats(client, userId);
  const ratio = spent > 0 ? won / spent : 0;
  if (isGoodDay(userId, settings, now)) {
    const maxProfit = Number(settings.game_luck_good_max_profit);
    if (ratio < Number(settings.game_luck_good_rtp) && won - spent < maxProfit) {
      for (let t = 0; t < Number(settings.game_luck_good_rolls) && !isWin(r); t++) r = roll();
    }
  } else if (isWin(r) && spent > 0 && ratio > Number(settings.game_luck_bad_rtp) && random() < Number(settings.game_luck_bad_chance)) {
    r = roll();
  }
  return r;
}

module.exports = { wibDay, goodDays, isGoodDay, todayStats, decide };
