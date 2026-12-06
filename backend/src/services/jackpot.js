const crypto = require('crypto');
const db = require('../db');
const { getSettings } = require('./settings');
const { ApiError, badRequest } = require('../lib/errors');
const wallet = require('./wallet');

/**
 * Lucky Gift (jackpot): tiap gift bertanda jackpot memberi satu undian per jumlah gift (combo = banyak undian).
 * Menang = pengirim menerima koin sebesar harga gift x pengali (dibatasi jackpot_max_win). Host selalu menerima jackpot_host_share dari harga.
 * RTP = rata-rata koin kembali / koin dibayar. Kasus terburuk bagian host = bagian host / (1 - RTP) bila semua kemenangan diputar ulang jadi gift.
 */

const DAY_START = `date_trunc('day', now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta'`;

/** Terima array [[pengali, peluang%], ...] atau teks "2:12, 3:4". Hasil: [{mult, chance}] terurut pengali naik. */
function parseTable(raw) {
  let pairs;
  if (typeof raw === 'string') {
    pairs = raw.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean).map((s) => s.split(/[:=x×]+/).map((x) => Number(x.replace(',', '.'))));
  } else if (Array.isArray(raw)) {
    pairs = raw.map((p) => (Array.isArray(p) ? p.map(Number) : [Number(p.mult), Number(p.chance)]));
  } else throw badRequest('Tabel pengali tidak valid');
  if (!pairs.length) throw badRequest('Tabel pengali kosong');
  const seen = new Set();
  for (const [m, c] of pairs) {
    if (!Number.isInteger(m) || m < 2 || m > 100000) throw badRequest('Pengali harus bilangan bulat 2 sampai 100000');
    if (!(c > 0 && c <= 100)) throw badRequest('Peluang tiap pengali harus lebih dari 0 dan paling banyak 100 (%)');
    if (seen.has(m)) throw badRequest(`Pengali x${m} muncul dua kali`);
    seen.add(m);
  }
  if (pairs.reduce((a, [, c]) => a + c, 0) > 100) throw badRequest('Jumlah peluang semua pengali melebihi 100%');
  return pairs.map(([mult, chance]) => ({ mult, chance })).sort((a, b) => a.mult - b.mult);
}

const tableOf = (settings) => parseTable(settings.jackpot_table);

/** RTP untuk satu harga gift dengan batas kemenangan */
function rtpFor(table, price, maxWin) {
  const cap = maxWin > 0 ? maxWin : Infinity;
  return table.reduce((a, { mult, chance }) => a + (chance / 100) * (Math.min(price * mult, cap) / price), 0);
}

/** Ringkasan untuk admin: RTP per harga, peluang menang, kasus terburuk, status. prices = daftar harga gift jackpot aktif. */
function statsOf(settings, prices) {
  const table = tableOf(settings);
  const maxWin = Number(settings.jackpot_max_win);
  const share = Number(settings.jackpot_host_share);
  const list = prices.length ? prices : [1];
  const perPrice = list.map((price) => ({ price, rtp: rtpFor(table, price, maxWin) }));
  const rtpTable = Math.max(...perPrice.map((p) => p.rtp));
  // Kolam aktif: hadiah tidak bisa melebihi yang masuk, jadi RTP nyata dibatasi persen kolam
  const poolOn = Number(settings.jackpot_pool_enabled) === 1;
  const poolPct = Number(settings.jackpot_pool_percent) / 100;
  const boost = Number(settings.jackpot_pool_hot) > 0 ? Number(settings.jackpot_pool_boost) / 100 : 1;
  const rtp = poolOn ? Math.min(rtpTable * Math.max(1, boost), poolPct) : rtpTable;
  const hit = table.reduce((a, t) => a + t.chance, 0);
  const worst = rtp >= 1 ? Infinity : share / (1 - rtp);
  const rtpMax = Number(settings.jackpot_rtp_max) / 100;
  const worstMax = Number(settings.jackpot_worst_max) / 100;
  const pct = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 10 : 999);
  return {
    table: table.map((t) => ({ mult: t.mult, chance: t.chance })),
    prices: perPrice.map((p) => ({ price: p.price, rtp: pct(p.rtp), maxMult: maxWin > 0 ? Math.floor(maxWin / p.price) : null })),
    rtp: pct(rtp),
    rtpTable: pct(rtpTable),
    pool: { enabled: poolOn, percent: Number(settings.jackpot_pool_percent), hot: Number(settings.jackpot_pool_hot), boost: Number(settings.jackpot_pool_boost) },
    hitChance: Math.round(hit * 100) / 100,
    hostShare: pct(share),
    worstHost: pct(worst),
    rtpMax: Number(settings.jackpot_rtp_max),
    worstMax: Number(settings.jackpot_worst_max),
    maxWin,
    pity: Number(settings.jackpot_pity),
    dailySpendLimit: Number(settings.jackpot_daily_spend_limit),
    status: !prices.length ? 'empty' : rtp > rtpMax || worst > worstMax ? 'blocked' : worst > worstMax * 0.8 ? 'warn' : 'ok',
  };
}

async function pricesOf(client) {
  const { rows } = await client.query(`SELECT DISTINCT price FROM gifts WHERE active AND jackpot ORDER BY price`);
  return rows.map((r) => Number(r.price));
}

async function stats(client = db, settings = null) {
  return statsOf(settings || (await getSettings(client)), await pricesOf(client));
}

/** Tolak bila pengaturan (settings gabungan) atau daftar gift membuat RTP / bagian host kasus terburuk melewati batas. */
async function assertSafe(client, settings) {
  const st = await stats(client, settings);
  if (st.status === 'blocked') {
    throw badRequest(`Lucky Gift ditolak: RTP ${st.rtp}% (maks ${st.rtpMax}%), bagian host kasus terburuk ${st.worstHost}% (maks ${st.worstMax}%)`);
  }
  return st;
}

async function spentToday(client, userId) {
  const { rows } = await client.query(`SELECT COALESCE(SUM(paid), 0)::bigint AS n FROM jackpot_draws WHERE user_id = $1 AND created_at >= ${DAY_START}`, [userId]);
  return Number(rows[0].n);
}

/** Info untuk app: tabel peluang, batas, dan sisa belanja hari ini. */
async function config(userId) {
  const settings = await getSettings(db);
  const table = tableOf(settings);
  const limit = Number(settings.jackpot_daily_spend_limit);
  const spent = limit > 0 ? await spentToday(db, userId) : 0;
  return {
    table: table.map((t) => ({ mult: t.mult, chancePercent: t.chance })),
    maxWin: Number(settings.jackpot_max_win),
    pity: Number(settings.jackpot_pity),
    dailySpendLimit: limit,
    remainingSpend: limit > 0 ? Math.max(0, limit - spent) : null,
  };
}

/**
 * Undian `count` kali untuk gift berharga `price`. Mengembalikan { win, hits, best, dry, balance }.
 * pool = { balance } (kolam aktif): kemenangan dibayar dari saldo kolam. Bila saldo tidak cukup untuk pengali yang keluar,
 * hasil diturunkan ke pengali terbesar yang masih terbayar (atau kosong). Saldo kolam >= jackpot_pool_hot menaikkan peluang.
 */
function draw(settings, price, count, dry, pool = null) {
  const table = tableOf(settings);
  const maxWin = Number(settings.jackpot_max_win) > 0 ? Number(settings.jackpot_max_win) : Infinity;
  const pity = Number(settings.jackpot_pity);
  const smallest = table[0].mult;
  const hot = pool ? Number(settings.jackpot_pool_hot) : 0;
  const boost = Math.max(1, Number(settings.jackpot_pool_boost) / 100 || 1);
  const amountOf = (m) => Math.min(price * m, maxWin);
  let balance = pool ? pool.balance : Infinity;
  let win = 0;
  let hits = 0;
  let best = 0;
  for (let i = 0; i < count; i++) {
    let mult = 0;
    if (pity > 0 && dry >= pity) {
      mult = smallest;
    } else {
      const r = (crypto.randomInt(0, 1_000_000_000) / 1_000_000_000) * 100;
      const f = hot > 0 && balance >= hot ? boost : 1;
      let acc = 0;
      for (const t of table) {
        acc += t.chance * f;
        if (r < acc) {
          mult = t.mult;
          break;
        }
      }
    }
    if (mult > 0 && pool && amountOf(mult) > balance) {
      // Kolam tidak cukup: turunkan ke pengali terbesar yang masih terbayar
      const ok = table.filter((t) => t.mult <= mult && amountOf(t.mult) <= balance);
      mult = ok.length ? ok[ok.length - 1].mult : 0;
    }
    if (mult > 0) {
      const amt = amountOf(mult);
      win += amt;
      balance -= amt;
      hits++;
      best = Math.max(best, mult);
      dry = 0;
    } else dry++;
  }
  return { win, hits, best, dry, balance };
}

/** Sebelum mendebit: tolak bila melewati batas belanja harian Lucky Gift. */
async function assertSpend(client, userId, total, settings) {
  const limit = Number(settings.jackpot_daily_spend_limit);
  if (limit <= 0) return;
  if ((await spentToday(client, userId)) + total > limit) {
    throw new ApiError(429, 'JACKPOT_LIMIT', `Batas belanja Lucky Gift ${limit} koin per hari sudah tercapai`);
  }
}

/** Di dalam transaksi setelah koin didebit dan host dibayar: undi, kreditkan kemenangan, catat. */
async function settle(client, { userId, hostId, gift, count, total, hostDiamonds, ctx, ref, settings }) {
  await client.query(`INSERT INTO jackpot_streaks (user_id, dry) VALUES ($1, 0) ON CONFLICT DO NOTHING`, [userId]);
  const { rows } = await client.query(`SELECT dry FROM jackpot_streaks WHERE user_id = $1 FOR UPDATE`, [userId]);
  const poolOn = Number(settings.jackpot_pool_enabled) === 1;
  let pool = null;
  let inflow = 0;
  if (poolOn) {
    // Kiriman ini mengisi kolam lebih dulu, lalu hadiah dibayar dari saldo kolam
    inflow = Math.floor((total * Number(settings.jackpot_pool_percent)) / 100);
    const pr = await client.query(`SELECT balance FROM jackpot_pool WHERE id = 1 FOR UPDATE`);
    pool = { balance: Number(pr.rows[0].balance) + inflow };
  }
  const r = draw(settings, Number(gift.price), count, Number(rows[0].dry), pool);
  if (poolOn) {
    await client.query(`UPDATE jackpot_pool SET balance = $1, in_total = in_total + $2, out_total = out_total + $3, updated_at = now() WHERE id = 1`, [r.balance, inflow, r.win]);
  }
  await client.query(`UPDATE jackpot_streaks SET dry = $2 WHERE user_id = $1`, [userId, r.dry]);
  if (r.win > 0) await wallet.creditCoins(client, userId, r.win, 'jackpot_win', ref);
  await client.query(
    `INSERT INTO jackpot_draws (user_id, host_id, gift_id, price, count, paid, host_diamonds, win_coins, hits, best_mult, context)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [userId, hostId, gift.id, Number(gift.price), count, total, hostDiamonds, r.win, r.hits, r.best, ctx]
  );
  return { winCoins: r.win, hits: r.hits, bestMult: r.best };
}

/** Keadaan kolam hadiah untuk panel admin. */
async function poolState(client = db) {
  const settings = await getSettings(client);
  const { rows } = await client.query(`SELECT balance, in_total, out_total, seed_total FROM jackpot_pool WHERE id = 1`);
  const r = rows[0] || {};
  return {
    enabled: Number(settings.jackpot_pool_enabled) === 1,
    percent: Number(settings.jackpot_pool_percent),
    hot: Number(settings.jackpot_pool_hot),
    boost: Number(settings.jackpot_pool_boost),
    balance: Number(r.balance || 0),
    inTotal: Number(r.in_total || 0),
    outTotal: Number(r.out_total || 0),
    seedTotal: Number(r.seed_total || 0),
  };
}

/** Admin menambah (amount > 0) atau mengurangi (amount < 0) saldo kolam. Saldo tidak boleh minus. */
async function poolAdjust(amount) {
  const n = Math.round(Number(amount));
  if (!Number.isFinite(n) || n === 0 || Math.abs(n) > 1e10) throw badRequest('Jumlah koin tidak valid');
  const { rows } = await db.query(
    `UPDATE jackpot_pool SET balance = balance + $1, seed_total = seed_total + $1, updated_at = now() WHERE id = 1 AND balance + $1 >= 0 RETURNING balance`,
    [n]
  );
  if (!rows.length) throw badRequest('Saldo kolam tidak cukup untuk dikurangi');
  return poolState();
}

module.exports = { poolState, poolAdjust, parseTable, tableOf, rtpFor, statsOf, stats, assertSafe, config, draw, assertSpend, settle, pricesOf };
