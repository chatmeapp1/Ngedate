const db = require('../db');
const wallet = require('./wallet');
const { getSettings } = require('./settings');
const gameLuck = require('./gameLuck');
const { levelOf } = require('./membership');
const { ApiError, badRequest } = require('../lib/errors');
const engine = require('./slotsEngine');

/** Game Slot 77: taruhan dipilih dari BETS, hasil diundi di server (slotsEngine), kemenangan dibatasi slots_max_win per putaran. */
const BETS = [500, 1000, 5000, 10000, 30000, 50000];

function assertAllowed(settings, info) {
  if (!Number(settings.slots_enabled)) throw new ApiError(403, 'SLOTS_OFF', 'Game sedang tidak aktif');
  if (info.role !== 'user') throw new ApiError(403, 'SLOTS_ROLE', 'Game hanya untuk penonton');
  if (info.level < Number(settings.game_min_level)) throw new ApiError(403, 'LEVEL_TOO_LOW', `Game terbuka mulai level ${settings.game_min_level}`);
}

async function userInfo(client, userId, settings) {
  const { rows } = await client.query(`SELECT coins, topup_total, role FROM users WHERE id = $1`, [userId]);
  const u = rows[0];
  return { coins: Number(u.coins), role: u.role, level: levelOf(Number(u.topup_total || 0), settings.level_thresholds) };
}

async function state(userId) {
  const settings = await getSettings(db);
  const info = await userInfo(db, userId, settings);
  assertAllowed(settings, info);
  const { rows: hist } = await db.query(`SELECT id, bet, win, result FROM slots_spins WHERE user_id = $1 ORDER BY id DESC LIMIT 10`, [userId]);
  const { rows: today } = await db.query(
    `SELECT COALESCE(SUM(win), 0)::bigint AS win, COALESCE(SUM(win - bet), 0)::bigint AS net FROM slots_spins WHERE user_id = $1
       AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta')`,
    [userId]
  );
  return {
    coins: info.coins,
    level: info.level,
    bets: BETS,
    symbols: engine.SYMBOLS,
    triple: engine.TRIPLE,
    pair: engine.PAIR,
    mixedBar: engine.MIXED_BAR,
    history: hist.map((h) => ({ id: Number(h.id), bet: Number(h.bet), win: Number(h.win), reels: h.result.reels })),
    todayWin: Number(today[0].win),
    todayNet: Number(today[0].net),
  };
}

async function spin(userId, bet, liveId) {
  if (!BETS.includes(bet)) throw badRequest('Jumlah taruhan tidak valid');
  const notices = [];
  const out = await db.tx(async (client) => {
    const settings = await getSettings(client);
    const info = await userInfo(client, userId, settings);
    assertAllowed(settings, info);
    await wallet.lockUsers(client, [userId]);
    const r = await gameLuck.decide(client, userId, settings, () => engine.spin(bet), (x) => x.win > 0);
    await wallet.debitCoins(client, userId, bet, 'slots_bet', { type: 'slots' });
    const win = Math.min(r.win, Number(settings.slots_max_win));
    let coins;
    if (win > 0) coins = await wallet.creditCoins(client, userId, win, 'slots_win', { type: 'slots' });
    else coins = (await userInfo(client, userId, settings)).coins;
    let live = null;
    if (Number.isInteger(liveId) && liveId > 0) {
      const { rows } = await client.query(`SELECT 1 FROM live_streams WHERE id = $1 AND status = 'live'`, [liveId]);
      if (rows.length) live = liveId;
    }
    const { rows: ins } = await client.query(`INSERT INTO slots_spins (user_id, bet, win, result, live_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`, [userId, bet, win, JSON.stringify({ reels: r.reels, mult: r.mult, kind: r.kind }), live]);
    const min = Number(settings.slots_win_notify_min);
    if (live && min > 0 && win >= min) {
      const { rows: u } = await client.query(`SELECT display_name, avatar_url FROM users WHERE id = $1`, [userId]);
      notices.push({ roundId: `s${ins[0].id}`, liveId: live, userId, displayName: u[0].display_name, avatarUrl: u[0].avatar_url, coins: win, game: 'Slot 77' });
    }
    return { id: Number(ins[0].id), bet, win, capped: r.win > win, reels: r.reels, mult: r.mult, kind: r.kind, coins };
  });
  if (notices.length) {
    const live = require('./live');
    for (const n of notices) {
      try {
        live.postParkWin(n);
      } catch (e) {
        console.error('slots notice', e.message);
      }
    }
  }
  return out;
}

module.exports = { BETS, state, spin };
