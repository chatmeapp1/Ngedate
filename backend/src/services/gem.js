const db = require('../db');
const wallet = require('./wallet');
const { getSettings } = require('./settings');
const gameLuck = require('./gameLuck');
const { levelOf } = require('./membership');
const { ApiError, badRequest } = require('../lib/errors');
const engine = require('./gemEngine');

/** Game Lucky Gem: taruhan dipilih dari BETS, hasil diundi di server (gemEngine), kemenangan dibatasi gem_max_win per putaran. */
const BETS = [500, 1000, 10000, 30000, 50000];

function assertAllowed(settings, info) {
  if (!Number(settings.gem_enabled)) throw new ApiError(403, 'GEM_OFF', 'Game sedang tidak aktif');
  if (info.role !== 'user') throw new ApiError(403, 'GEM_ROLE', 'Game hanya untuk penonton');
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
  const { rows: hist } = await db.query(`SELECT id, bet, extra, win FROM gem_spins WHERE user_id = $1 ORDER BY id DESC LIMIT 10`, [userId]);
  const { rows: today } = await db.query(
    `SELECT COALESCE(SUM(win - cost), 0)::bigint AS net FROM gem_spins WHERE user_id = $1
       AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta')`,
    [userId]
  );
  return {
    coins: info.coins,
    level: info.level,
    bets: BETS,
    extraCost: engine.EXTRA_COST,
    pay: engine.PAY,
    lines: engine.LINES,
    history: hist.map((h) => ({ id: Number(h.id), bet: Number(h.bet), extra: h.extra, win: Number(h.win) })),
    todayNet: Number(today[0].net),
  };
}

async function spin(userId, bet, extra, liveId) {
  if (!BETS.includes(bet)) throw badRequest('Jumlah taruhan tidak valid');
  extra = !!extra;
  const notices = [];
  const out = await db.tx(async (client) => {
    const settings = await getSettings(client);
    const info = await userInfo(client, userId, settings);
    assertAllowed(settings, info);
    await wallet.lockUsers(client, [userId]);
    const r = await gameLuck.decide(client, userId, settings, () => engine.spin(bet, extra), (x) => x.win > 0);
    const cost = r.cost;
    await wallet.debitCoins(client, userId, cost, 'gem_bet', { type: 'gem' });
    const win = Math.min(r.win, Number(settings.gem_max_win));
    let coins;
    if (win > 0) coins = await wallet.creditCoins(client, userId, win, 'gem_win', { type: 'gem' });
    else coins = (await userInfo(client, userId, settings)).coins;
    let live = null;
    if (Number.isInteger(liveId) && liveId > 0) {
      const { rows } = await client.query(`SELECT 1 FROM live_streams WHERE id = $1 AND status = 'live'`, [liveId]);
      if (rows.length) live = liveId;
    }
    const { rows: ins } = await client.query(`INSERT INTO gem_spins (user_id, bet, extra, cost, win, result, live_id) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`, [userId, bet, extra, cost, win, JSON.stringify({ grid: r.grid, strip: r.strip, mult: r.mult, lines: r.lines, wheel: r.wheel }), live]);
    const min = Number(settings.gem_win_notify_min);
    if (live && min > 0 && win >= min) {
      const { rows: u } = await client.query(`SELECT display_name, avatar_url FROM users WHERE id = $1`, [userId]);
      notices.push({ roundId: `g${ins[0].id}`, liveId: live, userId, displayName: u[0].display_name, avatarUrl: u[0].avatar_url, coins: win, game: 'Lucky Gem' });
    }
    return { id: Number(ins[0].id), bet, extra, cost, win, capped: r.win > win, grid: r.grid, strip: r.strip, mult: r.mult, lines: r.lines, wheel: r.wheel, coins };
  });
  if (notices.length) {
    const live = require('./live');
    for (const n of notices) {
      try {
        live.postParkWin(n);
      } catch (e) {
        console.error('gem notice', e.message);
      }
    }
  }
  return out;
}

module.exports = { BETS, state, spin };
