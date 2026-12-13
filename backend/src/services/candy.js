const db = require('../db');
const wallet = require('./wallet');
const { getSettings } = require('./settings');
const gameLuck = require('./gameLuck');
const { levelOf } = require('./membership');
const { ApiError, badRequest } = require('../lib/errors');
const engine = require('./candyEngine');

/** Game Sweet Candy: taruhan dipilih dari BETS, semua hasil (kombo, putaran gratis) diundi di server, kemenangan dibatasi candy_max_win per ronde. */
const BETS = [100, 500, 1000, 10000, 30000, 50000];

function assertAllowed(settings, info) {
  if (!Number(settings.candy_enabled)) throw new ApiError(403, 'CANDY_OFF', 'Game sedang tidak aktif');
  if (info.role !== 'user') throw new ApiError(403, 'CANDY_ROLE', 'Game hanya untuk penonton');
  if (info.level < Number(settings.game_min_level)) throw new ApiError(403, 'LEVEL_TOO_LOW', `Game terbuka mulai level ${settings.game_min_level}`);
}

async function userInfo(client, userId, settings) {
  const { rows } = await client.query(`SELECT coins, topup_total, role FROM users WHERE id = $1`, [userId]);
  const u = rows[0];
  return { coins: Number(u.coins), role: u.role, level: levelOf(Number(u.topup_total || 0), settings.level_thresholds) };
}

// Data untuk animasi di layar: grid[kolom][baris], tiap langkah = satu babak kombo
const viewSpin = (s) => ({
  grid: s.grid,
  scatters: s.scatters,
  retrigger: s.retrigger || 0,
  bonus: s.bonus || 0,
  mult: Math.round(s.mult * 1000) / 1000,
  steps: s.steps.map((t) => ({ wins: t.wins, remove: t.remove, wilds: t.wilds, big: t.big, mult: t.mult, win: Math.round(t.win * 1000) / 1000, grid: t.grid })),
});

async function state(userId) {
  const settings = await getSettings(db);
  const info = await userInfo(db, userId, settings);
  assertAllowed(settings, info);
  const { rows: hist } = await db.query(`SELECT id, bet, win FROM candy_spins WHERE user_id = $1 ORDER BY id DESC LIMIT 10`, [userId]);
  const { rows: today } = await db.query(
    `SELECT COALESCE(SUM(win), 0)::bigint AS win, COALESCE(SUM(win - cost), 0)::bigint AS net FROM candy_spins WHERE user_id = $1
       AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta')`,
    [userId]
  );
  return {
    coins: info.coins,
    level: info.level,
    bets: BETS,
    symbols: engine.SYMBOLS,
    cols: engine.COLS,
    rows: engine.ROWS,
    pay: engine.PARAMS.pay,
    buyX: engine.PARAMS.buyX,
    extraX: 1.5,
    freeSpins: engine.FREE_SPINS,
    history: hist.map((h) => ({ id: Number(h.id), bet: Number(h.bet), win: Number(h.win) })),
    todayWin: Number(today[0].win),
    todayNet: Number(today[0].net),
  };
}

/** Satu ronde: { bet, extra (Taruhan Ekstra x1,5), buy (Beli Fitur: langsung putaran gratis) } */
async function spin(userId, bet, opts, liveId) {
  if (!BETS.includes(bet)) throw badRequest('Jumlah taruhan tidak valid');
  const mode = { extra: !!opts.extra, buy: !!opts.buy };
  const cost = Math.round(bet * engine.costX(mode));
  const notices = [];
  const out = await db.tx(async (client) => {
    const settings = await getSettings(client);
    const info = await userInfo(client, userId, settings);
    assertAllowed(settings, info);
    await wallet.lockUsers(client, [userId]);
    // Sudah MAX_ZONK putaran berturut-turut tanpa menang (Beli Fitur tidak dihitung): putaran ini dijamin menang
    let forceWin = false;
    if (!mode.buy) {
      const { rows: last } = await client.query(
        `SELECT win FROM candy_spins WHERE user_id = $1 AND NOT COALESCE((result->>'buy')::boolean, false) ORDER BY id DESC LIMIT $2`,
        [userId, engine.MAX_ZONK]
      );
      forceWin = last.length >= engine.MAX_ZONK && last.every((x) => Number(x.win) === 0);
    }
    // Beli Fitur pertama kali untuk pemain ini: hasil minimal firstBuyX x harga
    let firstBuy = false;
    if (mode.buy) {
      const { rows: prev } = await client.query(`SELECT 1 FROM candy_spins WHERE user_id = $1 AND COALESCE((result->>'buy')::boolean, false) LIMIT 1`, [userId]);
      firstBuy = !prev.length;
    }
    const costX = engine.costX(mode);
    const r = await gameLuck.decide(client, userId, settings, () => engine.play({ ...mode, forceWin, firstBuy }), (x) => (mode.buy ? x.mult >= costX : x.mult > 0), { lock: forceWin || firstBuy });
    await wallet.debitCoins(client, userId, cost, 'candy_bet', { type: 'candy' });
    const raw = Math.floor(bet * r.mult);
    const win = Math.min(raw, Number(settings.candy_max_win));
    let coins;
    if (win > 0) coins = await wallet.creditCoins(client, userId, win, 'candy_win', { type: 'candy' });
    else coins = (await userInfo(client, userId, settings)).coins;
    let live = null;
    if (Number.isInteger(liveId) && liveId > 0) {
      const { rows } = await client.query(`SELECT 1 FROM live_streams WHERE id = $1 AND status = 'live'`, [liveId]);
      if (rows.length) live = liveId;
    }
    const summary = { mult: Math.round(r.mult * 1e6) / 1e6, extra: mode.extra, buy: mode.buy, free: r.free ? r.free.spins.length : 0 };
    const { rows: ins } = await client.query(`INSERT INTO candy_spins (user_id, bet, cost, win, result, live_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`, [userId, bet, cost, win, JSON.stringify(summary), live]);
    const min = Number(settings.candy_win_notify_min);
    if (live && min > 0 && win >= min) {
      const { rows: u } = await client.query(`SELECT display_name, avatar_url FROM users WHERE id = $1`, [userId]);
      notices.push({ roundId: `c${ins[0].id}`, liveId: live, userId, displayName: u[0].display_name, avatarUrl: u[0].avatar_url, coins: win, game: 'Sweet Candy' });
    }
    return {
      id: Number(ins[0].id),
      bet,
      cost,
      win,
      capped: raw > win,
      mult: r.mult,
      main: viewSpin(r.main),
      free: r.free ? { mult: Math.round(r.free.mult * 1000) / 1000, spins: r.free.spins.map(viewSpin) } : null,
      coins,
    };
  });
  if (notices.length) {
    const live = require('./live');
    for (const n of notices) {
      try {
        live.postParkWin(n);
      } catch (e) {
        console.error('candy notice', e.message);
      }
    }
  }
  return out;
}

module.exports = { BETS, state, spin };
