const crypto = require('crypto');
const gameLuck = require('./gameLuck');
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
/** Pengali peluang Lucky Gift dari pola hari wangi / hari bau (hari yang sama dengan game slot). */
function dayFactor(userId, settings, now) {
  if (!Number(settings.jackpot_luck_enabled)) return 1;
  return Math.max(0, (gameLuck.isGoodDay(userId, settings, now) ? Number(settings.jackpot_luck_good) : Number(settings.jackpot_luck_bad)) / 100);
}

/** Rata-rata pengali seminggu (hari wangi x pengali wangi + hari bau x pengali bau) / 7. */
function weekFactor(settings) {
  if (!Number(settings.jackpot_luck_enabled)) return 1;
  const days = Math.max(0, Math.min(7, Math.round(Number(settings.game_luck_days) || 0)));
  return (days * Number(settings.jackpot_luck_good) + (7 - days) * Number(settings.jackpot_luck_bad)) / 700;
}

function statsOf(settings, prices) {
  const table = tableOf(settings);
  const maxWin = Number(settings.jackpot_max_win);
  const share = Number(settings.jackpot_host_share);
  const list = prices.length ? prices : [1];
  const perPrice = list.map((price) => ({ price, rtp: rtpFor(table, price, maxWin) }));
  // Pola hari wangi/bau ikut dihitung: RTP rata-rata seminggu
  const rtpTable = Math.max(...perPrice.map((p) => p.rtp)) * weekFactor(settings);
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
function draw(settings, price, count, dry, pool = null, dayF = 1) {
  const table = tableOf(settings);
  const maxWin = Number(settings.jackpot_max_win) > 0 ? Number(settings.jackpot_max_win) : Infinity;
  const pity = Number(settings.jackpot_pity);
  const smallest = table[0].mult;
  // pool.hot / pool.boost / pool.novelty menimpa pengaturan kolam global (dipakai kolam per room)
  const hot = pool ? (pool.hot !== undefined ? Number(pool.hot) : Number(settings.jackpot_pool_hot)) : 0;
  const boost = Math.max(1, (pool && pool.boost !== undefined ? Number(pool.boost) : Number(settings.jackpot_pool_boost)) / 100 || 1);
  const noveltyBoost = pool && pool.novelty ? Math.max(1, Number(pool.noveltyBoost) / 100 || 1) : 1;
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
      const f = Math.max(hot > 0 && balance >= hot ? boost : 1, noveltyBoost) * dayF;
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

const WIB_DAY = `(now() AT TIME ZONE 'Asia/Jakarta')::date`;

/**
 * Jatah kemenangan besar harian (jackpot_big_*): jadwal jam acak dibuat sekali per hari; jadwal baru ditambah bila jatah dinaikkan
 * (jam acak antara sekarang dan akhir hari). Mengembalikan pengali bila kiriman ini mendapat jatah, atau 0.
 */
async function claimBig(client, userId, gift, settings) {
  const daily = Math.round(Number(settings.jackpot_big_daily) || 0);
  const mult = Math.round(Number(settings.jackpot_big_mult) || 0);
  if (!Number(settings.jackpot_big_enabled) || daily <= 0 || mult <= 0) return 0;
  const price = Number(gift.price);
  if (price < Number(settings.jackpot_big_min_price || 0)) return 0;
  // Gift mahal: peluang mengambil jatah = harga acuan / harga (gift 1.000 dengan acuan 100 = 10%); gagal = jatah tetap untuk kiriman berikutnya
  const ref = Number(settings.jackpot_big_price_ref) || 0;
  if (ref > 0 && price > ref && crypto.randomInt(0, 1_000_000) >= Math.floor((ref / price) * 1_000_000)) return 0;
  // Batas koin jatah besar: pengali diturunkan supaya harga x pengali tidak melebihi batas
  const capWin = Number(settings.jackpot_big_max_win) || 0;
  const eff = capWin > 0 ? Math.min(mult, Math.floor(capWin / price)) : mult;
  if (eff < 2) return 0;
  await client.query(`SELECT pg_advisory_xact_lock(860086)`);
  const { rows: st } = await client.query(
    `SELECT COUNT(*)::int AS total, COUNT(user_id)::int AS claimed, COUNT(*) FILTER (WHERE user_id = $1)::int AS mine
     FROM jackpot_big_slots WHERE day = ${WIB_DAY}`,
    [userId]
  );
  const { total, claimed, mine } = st[0];
  if (total < daily) {
    // Jam acak antara sekarang dan akhir hari (WIB)
    await client.query(
      `INSERT INTO jackpot_big_slots (day, release_at)
       SELECT ${WIB_DAY}, now() + random() * ((${DAY_START} + interval '1 day') - now()) FROM generate_series(1, $1)`,
      [daily - total]
    );
  }
  if (claimed >= daily) return 0;
  const perUser = Math.round(Number(settings.jackpot_big_per_user) || 0);
  if (perUser > 0 && mine >= perUser) return 0;
  const { rows } = await client.query(
    `UPDATE jackpot_big_slots SET user_id = $1, gift_id = $2, mult = $3, win = $4, claimed_at = now()
     WHERE id = (SELECT id FROM jackpot_big_slots WHERE day = ${WIB_DAY} AND user_id IS NULL AND release_at <= now() ORDER BY release_at LIMIT 1)
     RETURNING id`,
    [userId, gift.id, eff, price * eff]
  );
  return rows.length ? eff : 0;
}

/** Ringkasan jatah besar hari ini untuk panel. */
async function bigToday(client = db) {
  const { rows } = await client.query(
    `SELECT COUNT(*)::int AS total, COUNT(user_id)::int AS claimed, COALESCE(SUM(win), 0)::bigint AS paid FROM jackpot_big_slots WHERE day = ${WIB_DAY}`
  );
  return { total: rows[0].total, claimed: rows[0].claimed, paid: Number(rows[0].paid) };
}

/** Di dalam transaksi setelah koin didebit dan host dibayar: undi, kreditkan kemenangan, catat. */
async function settle(client, { userId, hostId, gift, count, total, hostDiamonds, ctx, ref, settings }) {
  await client.query(`INSERT INTO jackpot_streaks (user_id, dry) VALUES ($1, 0) ON CONFLICT DO NOTHING`, [userId]);
  const { rows } = await client.query(`SELECT dry FROM jackpot_streaks WHERE user_id = $1 FOR UPDATE`, [userId]);
  const poolOn = Number(settings.jackpot_pool_enabled) === 1;
  const roomMode = poolOn && Number(settings.jackpot_room_enabled) === 1 && ctx === 'live' && ref && ref.type === 'live';
  let pool = null;
  let inflow = 0;
  let toGlobal = 0;
  let toRoom = 0;
  if (poolOn) {
    // Kiriman ini mengisi kolam lebih dulu, lalu hadiah dibayar dari saldo kolam
    inflow = Math.floor((total * Number(settings.jackpot_pool_percent)) / 100);
    const pr = await client.query(`SELECT balance FROM jackpot_pool WHERE id = 1 FOR UPDATE`);
    const gBalance = Number(pr.rows[0].balance);
    if (!roomMode) {
      toGlobal = inflow;
      pool = { balance: gBalance + inflow };
    } else {
      const streamId = Number(ref.id);
      await client.query(`INSERT INTO jackpot_room_pool (stream_id, host_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [streamId, hostId]);
      const rr = (await client.query(`SELECT balance, seeded FROM jackpot_room_pool WHERE stream_id = $1 FOR UPDATE`, [streamId])).rows[0];
      let roomBalance = Number(rr.balance);
      let seed = 0;
      if (!rr.seeded) {
        // Modal awal room baru: sekali per host per hari, dibatasi total harian dan saldo kolam global
        const day = (await client.query(
          `SELECT COALESCE(SUM(seed_total), 0)::bigint AS total, COALESCE(SUM(seed_total) FILTER (WHERE host_id = $1), 0)::bigint AS mine
           FROM jackpot_room_pool WHERE created_at >= ${DAY_START}`,
          [hostId]
        )).rows[0];
        const cap = Number(settings.jackpot_room_seed_daily) - Number(day.total);
        if (Number(day.mine) === 0 && cap > 0) seed = Math.max(0, Math.min(Number(settings.jackpot_room_seed), gBalance, cap));
        await client.query(`UPDATE jackpot_room_pool SET seeded = true, seed_total = seed_total + $2, balance = balance + $2 WHERE stream_id = $1`, [streamId, seed]);
        roomBalance += seed;
      }
      toGlobal = Math.floor((inflow * Number(settings.jackpot_room_global_share)) / 100);
      toRoom = inflow - toGlobal;
      const st = (await client.query(`SELECT started_at FROM live_streams WHERE id = $1`, [streamId])).rows[0];
      const ageMin = st && st.started_at ? (Date.now() - new Date(st.started_at).getTime()) / 60000 : 0;
      pool = {
        balance: roomBalance + toRoom,
        hot: Number(settings.jackpot_room_hot),
        boost: Number(settings.jackpot_pool_boost),
        novelty: ageMin < Number(settings.jackpot_room_new_minutes),
        noveltyBoost: Number(settings.jackpot_room_new_boost),
        _stream: streamId,
        _seed: seed,
      };
    }
  }
  // Kiriman x1 bisa mendapat jatah kemenangan besar hari ini (di luar kolam & batas kemenangan per undian)
  const big = count === 1 ? await claimBig(client, userId, gift, settings) : 0;
  const r = big
    ? { win: Number(gift.price) * big, hits: 1, best: big, dry: 0, balance: pool ? pool.balance : Infinity }
    : draw(settings, Number(gift.price), count, Number(rows[0].dry), pool, dayFactor(userId, settings));
  if (poolOn && !roomMode) {
    await client.query(`UPDATE jackpot_pool SET balance = $1, in_total = in_total + $2, out_total = out_total + $3, updated_at = now() WHERE id = 1`, [r.balance, inflow, r.win]);
  } else if (roomMode) {
    await client.query(`UPDATE jackpot_room_pool SET balance = $2, in_total = in_total + $3, out_total = out_total + $4 WHERE stream_id = $1`, [pool._stream, r.balance, toRoom, r.win]);
    await client.query(
      `UPDATE jackpot_pool SET balance = balance + $1 - $2, in_total = in_total + $1, rooms_net = rooms_net + $2, updated_at = now() WHERE id = 1`,
      [toGlobal, pool._seed]
    );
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

/** Siaran berakhir: saldo kolam room dikembalikan ke kolam global. */
async function closeRoom(streamId) {
  await db.tx(async (client) => {
    await client.query(`SELECT 1 FROM jackpot_pool WHERE id = 1 FOR UPDATE`);
    const rr = (await client.query(`SELECT balance FROM jackpot_room_pool WHERE stream_id = $1 AND NOT closed FOR UPDATE`, [streamId])).rows[0];
    if (!rr) return;
    const bal = Number(rr.balance);
    await client.query(`UPDATE jackpot_room_pool SET balance = 0, closed = true WHERE stream_id = $1`, [streamId]);
    if (bal > 0) await client.query(`UPDATE jackpot_pool SET balance = balance + $1, rooms_net = rooms_net - $1, updated_at = now() WHERE id = 1`, [bal]);
  });
}

/** Keadaan kolam hadiah untuk panel admin. */
async function poolState(client = db) {
  const settings = await getSettings(client);
  const { rows } = await client.query(`SELECT balance, in_total, out_total, seed_total, rooms_net FROM jackpot_pool WHERE id = 1`);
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
    roomsNet: Number(r.rooms_net || 0),
    roomMode: Number(settings.jackpot_room_enabled) === 1,
    rooms: (await client.query(
      `SELECT p.stream_id, p.balance, p.in_total, p.out_total, p.seed_total, u.display_name, s.started_at
       FROM jackpot_room_pool p JOIN live_streams s ON s.id = p.stream_id JOIN users u ON u.id = p.host_id
       WHERE s.status <> 'ended' AND NOT p.closed ORDER BY p.balance DESC LIMIT 20`
    )).rows.map((x) => ({ streamId: Number(x.stream_id), host: x.display_name, balance: Number(x.balance), inTotal: Number(x.in_total), outTotal: Number(x.out_total), seedTotal: Number(x.seed_total), startedAt: x.started_at })),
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

module.exports = { claimBig, bigToday, dayFactor, weekFactor, closeRoom, poolState, poolAdjust, parseTable, tableOf, rtpFor, statsOf, stats, assertSafe, config, draw, assertSpend, settle, pricesOf };
