const crypto = require('crypto');
const db = require('../db');
const wallet = require('./wallet');
const { getSettings } = require('./settings');
const { levelOf } = require('./membership');
const { ApiError, badRequest } = require('../lib/errors');

/**
 * Game "Teen Pati" (Teen Patti): 3 tangan (hijau, biru, merah) masing-masing 3 kartu. Ronde bergulir global: taruhan dibuka patti_bet_seconds detik,
 * lalu kartu dibagi (DEAL_SECONDS) dan hasil tampil (RESULT_SECONDS). Kartu diacak server saat taruhan ditutup; tangan terkuat menang
 * (urutan Teen Patti: Trail > Pure Sequence > Sequence > Color > Pair > High Card; seri diputus jenis kartu tertinggi).
 * Tiap tangan menang dengan peluang sama (1/3) dan membayar PAYOUT x taruhan, jadi nilai kembali (RTP) = PAYOUT / 3 = 96,7%.
 * Ronde dihitung malas (dari waktu di database): tidak ada pengatur waktu yang harus berjalan.
 */
const SLOTS = [{ key: 'green' }, { key: 'blue' }, { key: 'red' }];
const PAYOUT = 2.9;
const CHIPS = [500, 1000, 10000, 30000, 50000];
const DEAL_SECONDS = 5;
const RESULT_SECONDS = 5;
const LOCK_KEY = 7210002;
const HAND_NAMES = ['high', 'pair', 'color', 'sequence', 'pure', 'trail'];

// Kartu 0-51: peringkat = c % 13 + 2 (2..14, As = 14), jenis = floor(c / 13) (0 keriting, 1 wajik, 2 hati, 3 sekop)
const rankOf = (c) => (c % 13) + 2;
const suitOf = (c) => Math.floor(c / 13);

/** Nilai tangan sebagai larik yang dibandingkan berurutan: [kategori 0-5, ...kunci, jenis kartu tertinggi]. */
function evalHand(cards) {
  const rs = cards.map(rankOf).sort((a, b) => b - a);
  const best = cards.slice().sort((a, b) => rankOf(b) - rankOf(a) || suitOf(b) - suitOf(a))[0];
  const flush = cards.every((c) => suitOf(c) === suitOf(cards[0]));
  const a23 = rs[0] === 14 && rs[1] === 3 && rs[2] === 2;
  const seq = a23 || (rs[0] - 1 === rs[1] && rs[1] - 1 === rs[2]);
  const seqKey = a23 ? 15 : rs[0]; // A-2-3 urutan tertinggi, lalu A-K-Q
  let cat;
  let key;
  if (rs[0] === rs[1] && rs[1] === rs[2]) { cat = 5; key = [rs[0]]; }
  else if (seq && flush) { cat = 4; key = [seqKey]; }
  else if (seq) { cat = 3; key = [seqKey]; }
  else if (flush) { cat = 2; key = rs; }
  else if (rs[0] === rs[1] || rs[1] === rs[2]) { const p = rs[0] === rs[1] ? rs[0] : rs[1]; cat = 1; key = [p, rs.find((r) => r !== p)]; }
  else { cat = 0; key = rs; }
  return [cat, ...key, suitOf(best)];
}
function compare(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d) return d;
  }
  return 0;
}

/** Kocok 52 kartu (Fisher-Yates, crypto) lalu bagi 3 tangan x 3 kartu; kembalikan { hands, result }. */
function deal() {
  const deck = Array.from({ length: 52 }, (_, i) => i);
  for (let i = 51; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  const hands = [deck.slice(0, 3), deck.slice(3, 6), deck.slice(6, 9)];
  const vals = hands.map(evalHand);
  let result = 0;
  for (let i = 1; i < 3; i++) if (compare(vals[i], vals[result]) > 0) result = i;
  return { hands, result, vals };
}

/** Selesaikan ronde yang taruhannya sudah ditutup (undi hasil, bayar pemenang). Aman dipanggil berulang. */
async function settleDue(client, settings, notices) {
  const { rows } = await client.query(`SELECT id FROM patti_rounds WHERE NOT settled AND bet_until <= now() ORDER BY id FOR UPDATE`);
  for (const r of rows) {
    const { hands, result } = deal();
    await client.query(`UPDATE patti_rounds SET result = $2, cards = $3, settled = true WHERE id = $1`, [r.id, result, JSON.stringify(hands)]);
    const { rows: wins } = await client.query(`SELECT id, user_id, amount FROM patti_bets WHERE round_id = $1 AND slot = $2`, [r.id, result]);
    for (const w of wins) {
      const payout = Math.floor(Number(w.amount) * PAYOUT);
      await wallet.lockUsers(client, [w.user_id]);
      await wallet.creditCoins(client, Number(w.user_id), payout, 'patti_win', { type: 'patti', id: Number(r.id) });
      await client.query(`UPDATE patti_bets SET payout = $2 WHERE id = $1`, [w.id, payout]);
    }
    // Kemenangan besar diumumkan hanya di room tempat pemain memasang taruhan
    const min = Number(settings.patti_win_notify_min);
    if (min > 0 && wins.length) {
      const { rows: big } = await client.query(
        `SELECT b.live_id, b.user_id, u.display_name, u.avatar_url, SUM(b.payout)::bigint AS payout
           FROM patti_bets b JOIN users u ON u.id = b.user_id
          WHERE b.round_id = $1 AND b.payout > 0 AND b.live_id IS NOT NULL
          GROUP BY b.live_id, b.user_id, u.display_name, u.avatar_url HAVING SUM(b.payout) >= $2`,
        [r.id, min]
      );
      for (const b of big) notices.push({ roundId: Number(r.id), liveId: Number(b.live_id), userId: Number(b.user_id), displayName: b.display_name, avatarUrl: b.avatar_url, coins: Number(b.payout), game: 'Teen Pati' });
    }
  }
}

/** Pastikan ada ronde yang sedang berjalan; kembalikan barisnya. Dipanggil di dalam transaksi. */
async function ensureRound(client, settings, notices = []) {
  await client.query(`SELECT pg_advisory_xact_lock($1)`, [LOCK_KEY]);
  await settleDue(client, settings, notices);
  const { rows } = await client.query(`SELECT *, now() AS server_now FROM patti_rounds WHERE ends_at > now() ORDER BY id DESC LIMIT 1`);
  if (rows.length) return rows[0];
  const bet = Math.max(10, Number(settings.patti_bet_seconds) || 25);
  const { rows: created } = await client.query(
    `INSERT INTO patti_rounds (bet_until, ends_at) VALUES (now() + make_interval(secs => $1), now() + make_interval(secs => $2)) RETURNING *, now() AS server_now`,
    [bet, bet + DEAL_SECONDS + RESULT_SECONDS]
  );
  return created[0];
}

async function userInfo(client, userId, settings) {
  const { rows } = await client.query(`SELECT coins, topup_total, role FROM users WHERE id = $1`, [userId]);
  const u = rows[0];
  return { coins: Number(u.coins), role: u.role, level: levelOf(Number(u.topup_total || 0), settings.level_thresholds) };
}

function assertAllowed(settings, info) {
  if (!Number(settings.patti_enabled)) throw new ApiError(403, 'PATTI_OFF', 'Game sedang tidak aktif');
  if (info.role !== 'user') throw new ApiError(403, 'PATTI_ROLE', 'Game hanya untuk penonton');
  if (info.level < Number(settings.patti_min_level)) throw new ApiError(403, 'LEVEL_TOO_LOW', `Game terbuka mulai level ${settings.patti_min_level}`);
}

async function state(userId) {
  const notices = [];
  const out = await db.tx(async (client) => {
    const settings = await getSettings(client);
    const info = await userInfo(client, userId, settings);
    assertAllowed(settings, info);
    const round = await ensureRound(client, settings, notices);
    const now = new Date(round.server_now).getTime();
    const betUntil = new Date(round.bet_until).getTime();
    const endsAt = new Date(round.ends_at).getTime();
    const phase = now < betUntil ? 'bet' : now < betUntil + DEAL_SECONDS * 1000 ? 'deal' : 'result';
    const { rows: mine } = await client.query(`SELECT slot, SUM(amount)::bigint AS amount FROM patti_bets WHERE round_id = $1 AND user_id = $2 GROUP BY slot`, [round.id, userId]);
    const { rows: hist } = await client.query(`SELECT id, result FROM patti_rounds WHERE settled AND id <> $1 ORDER BY id DESC LIMIT 12`, [round.id]);
    const { rows: prev } = await client.query(
      `SELECT r.id, r.result, COALESCE(SUM(b.amount), 0)::bigint AS bet, COALESCE(SUM(b.payout), 0)::bigint AS payout
         FROM patti_rounds r LEFT JOIN patti_bets b ON b.round_id = r.id AND b.user_id = $2
        WHERE r.settled AND r.id < $1 GROUP BY r.id ORDER BY r.id DESC LIMIT 1`,
      [round.id, userId]
    );
    const { rows: today } = await client.query(
      `SELECT COALESCE(SUM(payout - amount), 0)::bigint AS net FROM patti_bets WHERE user_id = $1
         AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta')`,
      [userId]
    );
    // Hasil ronde ini (setelah taruhan ditutup): peringkat pemenang dan taruhan/perolehan pengguna ini
    let winners = [];
    let my = { bet: 0, payout: 0 };
    if (phase !== 'bet') {
      const { rows: w } = await client.query(
        `SELECT u.id, u.display_name, u.avatar_url, SUM(b.payout)::bigint AS payout
           FROM patti_bets b JOIN users u ON u.id = b.user_id
          WHERE b.round_id = $1 AND b.payout > 0 GROUP BY u.id ORDER BY payout DESC, u.id LIMIT 5`,
        [round.id]
      );
      winners = w.map((r) => ({ id: Number(r.id), displayName: r.display_name, avatarUrl: r.avatar_url, payout: Number(r.payout) }));
      const { rows: m } = await client.query(`SELECT COALESCE(SUM(amount), 0)::bigint AS bet, COALESCE(SUM(payout), 0)::bigint AS payout FROM patti_bets WHERE round_id = $1 AND user_id = $2`, [round.id, userId]);
      my = { bet: Number(m[0].bet), payout: Number(m[0].payout) };
    }
    return {
      coins: info.coins,
      level: info.level,
      slots: SLOTS,
      payout: PAYOUT,
      chips: CHIPS,
      maxBetRound: Number(settings.patti_max_bet_round),
      round: {
        id: Number(round.id),
        phase,
        betLeft: Math.max(0, Math.ceil((betUntil - now) / 1000)),
        dealLeft: Math.max(0, Math.ceil((betUntil + DEAL_SECONDS * 1000 - now) / 1000)),
        endsLeft: Math.max(0, Math.ceil((endsAt - now) / 1000)),
        result: phase === 'bet' ? null : round.result,
        hands: phase === 'bet' || !round.cards ? null : round.cards.map((h) => ({ cards: h.map((c) => ({ rank: (c % 13) + 2, suit: Math.floor(c / 13) })), name: HAND_NAMES[evalHand(h)[0]] })),
      },
      winners,
      my,
      mine: mine.map((m) => ({ slot: Number(m.slot), amount: Number(m.amount) })),
      history: hist.map((h) => Number(h.result)),
      last: prev.length ? { id: Number(prev[0].id), result: Number(prev[0].result), bet: Number(prev[0].bet), payout: Number(prev[0].payout) } : null,
      todayNet: Number(today[0].net),
    };
  });
  flush(notices);
  return out;
}

/** Kirim pengumuman kemenangan ke room tempat pemain bermain (setelah transaksi selesai). */
function flush(notices) {
  if (!notices.length) return;
  const live = require('./live');
  for (const n of notices) {
    try {
      live.postParkWin(n);
    } catch (e) {
      console.error('park notice', e.message);
    }
  }
}

async function bet(userId, slot, amount, liveId) {
  if (!Number.isInteger(slot) || slot < 0 || slot >= SLOTS.length) throw badRequest('Tangan tidak valid');
  if (!CHIPS.includes(amount)) throw badRequest('Jumlah taruhan tidak valid');
  const notices = [];
  const out = await db.tx(async (client) => {
    const settings = await getSettings(client);
    const info = await userInfo(client, userId, settings);
    assertAllowed(settings, info);
    const round = await ensureRound(client, settings, notices);
    if (new Date(round.server_now).getTime() >= new Date(round.bet_until).getTime()) throw new ApiError(409, 'BET_CLOSED', 'Taruhan sudah ditutup');
    await wallet.lockUsers(client, [userId]);
    const { rows: mine } = await client.query(`SELECT COALESCE(SUM(amount), 0)::bigint AS total FROM patti_bets WHERE round_id = $1 AND user_id = $2`, [round.id, userId]);
    if (Number(mine[0].total) + amount > Number(settings.patti_max_bet_round)) throw new ApiError(409, 'BET_LIMIT', 'Batas taruhan ronde ini tercapai');
    const { rows: slotTotal } = await client.query(`SELECT COALESCE(SUM(amount), 0)::bigint AS total FROM patti_bets WHERE round_id = $1 AND slot = $2`, [round.id, slot]);
    if (Math.floor((Number(slotTotal[0].total) + amount) * PAYOUT) > Number(settings.patti_max_exposure)) throw new ApiError(409, 'SLOT_FULL', 'Tangan ini penuh untuk ronde ini, pilih tangan lain');
    const coins = await wallet.debitCoins(client, userId, amount, 'patti_bet', { type: 'patti', id: Number(round.id) });
    // room live tempat bermain (opsional; hanya dipakai untuk pengumuman kemenangan)
    let live = null;
    if (Number.isInteger(liveId) && liveId > 0) {
      const { rows } = await client.query(`SELECT 1 FROM live_streams WHERE id = $1 AND status = 'live'`, [liveId]);
      if (rows.length) live = liveId;
    }
    await client.query(`INSERT INTO patti_bets (round_id, user_id, slot, amount, live_id) VALUES ($1, $2, $3, $4, $5)`, [round.id, userId, slot, amount, live]);
    return { coins };
  });
  flush(notices);
  return out;
}

module.exports = { SLOTS, CHIPS, PAYOUT, HAND_NAMES, evalHand, compare, deal, state, bet };
