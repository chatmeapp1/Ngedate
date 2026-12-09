const crypto = require('crypto');
const db = require('../db');
const wallet = require('./wallet');
const { getSettings } = require('./settings');
const { levelOf } = require('./membership');
const { ApiError, badRequest } = require('../lib/errors');

/**
 * Game "Luck 77": roda 8 segmen (4 plum, 3 semangka, 1 angka 77) dengan 3 kotak taruhan. Ronde bergulir global: taruhan dibuka
 * luck_bet_seconds detik, lalu roda berputar (SPIN_SECONDS) dan hasil tampil (RESULT_SECONDS). Hasil diundi server saat taruhan ditutup.
 * Bila 77 menang, bisa ada bonus: plum, semangka, atau keduanya ikut menang (tiap kotak dibayar sesuai pengalinya sendiri).
 * Peluang (per 10.000) dipilih agar RTP tiap kotak sama persis 96,0%:
 *   plum x2 : 4.400 + 300 + 100 = 4.800   semangka x2 : 4.400 + 300 + 100 = 4.800   77 x8 : 500 + 300 + 300 + 100 = 1.200
 * Ronde dihitung malas (dari waktu di database): tidak ada pengatur waktu yang harus berjalan.
 */
const SLOTS = [
  { key: 'plum', mult: 2 },
  { key: 'melon', mult: 2 },
  { key: 'seven', mult: 8 },
];
// Letak simbol di roda (8 segmen searah jarum jam dari atas); tampilan memilih segmen dengan simbol hasil
const WHEEL = ['plum', 'melon', 'plum', 'seven', 'melon', 'plum', 'melon', 'plum'];
const CHIPS = [100, 500, 1000, 10000, 30000, 50000];
const SPIN_SECONDS = 5;
const RESULT_SECONDS = 5;
const LOCK_KEY = 7210003;

// Hasil yang mungkin: kotak utama (result) + kotak bonus. Bobot per 10.000.
const OUTCOMES = [
  { result: 0, bonus: [], w: 4400 },
  { result: 1, bonus: [], w: 4400 },
  { result: 2, bonus: [], w: 500 },
  { result: 2, bonus: [0], w: 300 },
  { result: 2, bonus: [1], w: 300 },
  { result: 2, bonus: [0, 1], w: 100 },
];
const TOTAL_W = OUTCOMES.reduce((a, o) => a + o.w, 0);

function draw() {
  let r = crypto.randomInt(0, TOTAL_W);
  for (const o of OUTCOMES) {
    if (r < o.w) return o;
    r -= o.w;
  }
  return OUTCOMES[0];
}
const maskOf = (bonus) => bonus.reduce((m, s) => m | (1 << s), 0);
const bonusOf = (mask) => SLOTS.map((_, i) => i).filter((i) => i !== 2 && (mask & (1 << i)));

/** Selesaikan ronde yang taruhannya sudah ditutup (undi hasil, bayar pemenang). Aman dipanggil berulang. */
async function settleDue(client, settings, notices) {
  const { rows } = await client.query(`SELECT id FROM luck_rounds WHERE NOT settled AND bet_until <= now() ORDER BY id FOR UPDATE`);
  for (const r of rows) {
    const o = draw();
    const winSlots = [o.result, ...o.bonus];
    await client.query(`UPDATE luck_rounds SET result = $2, bonus = $3, settled = true WHERE id = $1`, [r.id, o.result, maskOf(o.bonus)]);
    const { rows: wins } = await client.query(`SELECT id, user_id, amount, slot FROM luck_bets WHERE round_id = $1 AND slot = ANY($2::int[])`, [r.id, winSlots]);
    for (const w of wins) {
      const payout = Math.floor(Number(w.amount) * SLOTS[Number(w.slot)].mult);
      await wallet.lockUsers(client, [w.user_id]);
      await wallet.creditCoins(client, Number(w.user_id), payout, 'luck_win', { type: 'luck', id: Number(r.id) });
      await client.query(`UPDATE luck_bets SET payout = $2 WHERE id = $1`, [w.id, payout]);
    }
    // Kemenangan besar diumumkan hanya di room tempat pemain memasang taruhan
    const min = Number(settings.luck_win_notify_min);
    if (min > 0 && wins.length) {
      const { rows: big } = await client.query(
        `SELECT b.live_id, b.user_id, u.display_name, u.avatar_url, SUM(b.payout)::bigint AS payout
           FROM luck_bets b JOIN users u ON u.id = b.user_id
          WHERE b.round_id = $1 AND b.payout > 0 AND b.live_id IS NOT NULL
          GROUP BY b.live_id, b.user_id, u.display_name, u.avatar_url HAVING SUM(b.payout) >= $2`,
        [r.id, min]
      );
      for (const b of big) notices.push({ roundId: Number(r.id), liveId: Number(b.live_id), userId: Number(b.user_id), displayName: b.display_name, avatarUrl: b.avatar_url, coins: Number(b.payout), game: 'Luck 77' });
    }
  }
}

/** Pastikan ada ronde yang sedang berjalan; kembalikan barisnya. Dipanggil di dalam transaksi. */
async function ensureRound(client, settings, notices = []) {
  await client.query(`SELECT pg_advisory_xact_lock($1)`, [LOCK_KEY]);
  await settleDue(client, settings, notices);
  const { rows } = await client.query(`SELECT *, now() AS server_now FROM luck_rounds WHERE ends_at > now() ORDER BY id DESC LIMIT 1`);
  if (rows.length) return rows[0];
  const bet = Math.max(10, Number(settings.luck_bet_seconds) || 25);
  const { rows: created } = await client.query(
    `INSERT INTO luck_rounds (bet_until, ends_at) VALUES (now() + make_interval(secs => $1), now() + make_interval(secs => $2)) RETURNING *, now() AS server_now`,
    [bet, bet + SPIN_SECONDS + RESULT_SECONDS]
  );
  return created[0];
}

async function userInfo(client, userId, settings) {
  const { rows } = await client.query(`SELECT coins, topup_total, role FROM users WHERE id = $1`, [userId]);
  const u = rows[0];
  return { coins: Number(u.coins), role: u.role, level: levelOf(Number(u.topup_total || 0), settings.level_thresholds) };
}

function assertAllowed(settings, info) {
  if (!Number(settings.luck_enabled)) throw new ApiError(403, 'LUCK_OFF', 'Game sedang tidak aktif');
  if (info.role !== 'user') throw new ApiError(403, 'LUCK_ROLE', 'Game hanya untuk penonton');
  if (info.level < Number(settings.luck_min_level)) throw new ApiError(403, 'LEVEL_TOO_LOW', `Game terbuka mulai level ${settings.luck_min_level}`);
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
    const phase = now < betUntil ? 'bet' : now < betUntil + SPIN_SECONDS * 1000 ? 'spin' : 'result';
    const { rows: mine } = await client.query(`SELECT slot, SUM(amount)::bigint AS amount FROM luck_bets WHERE round_id = $1 AND user_id = $2 GROUP BY slot`, [round.id, userId]);
    const { rows: hist } = await client.query(`SELECT id, result FROM luck_rounds WHERE settled AND id <> $1 ORDER BY id DESC LIMIT 12`, [round.id]);
    const { rows: prev } = await client.query(
      `SELECT r.id, r.result, COALESCE(SUM(b.amount), 0)::bigint AS bet, COALESCE(SUM(b.payout), 0)::bigint AS payout
         FROM luck_rounds r LEFT JOIN luck_bets b ON b.round_id = r.id AND b.user_id = $2
        WHERE r.settled AND r.id < $1 GROUP BY r.id ORDER BY r.id DESC LIMIT 1`,
      [round.id, userId]
    );
    const { rows: today } = await client.query(
      `SELECT COALESCE(SUM(payout - amount), 0)::bigint AS net FROM luck_bets WHERE user_id = $1
         AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta')`,
      [userId]
    );
    // Hasil ronde ini (setelah taruhan ditutup): peringkat pemenang dan taruhan/perolehan pengguna ini
    let winners = [];
    let my = { bet: 0, payout: 0 };
    if (phase !== 'bet') {
      const { rows: w } = await client.query(
        `SELECT u.id, u.display_name, u.avatar_url, SUM(b.payout)::bigint AS payout, SUM(b.amount)::bigint AS bet
           FROM luck_bets b JOIN users u ON u.id = b.user_id
          WHERE b.round_id = $1 AND b.payout > 0 GROUP BY u.id ORDER BY payout DESC, u.id LIMIT 5`,
        [round.id]
      );
      winners = w.map((r) => ({ id: Number(r.id), displayName: r.display_name, avatarUrl: r.avatar_url, payout: Number(r.payout), bet: Number(r.bet) }));
      const { rows: m } = await client.query(`SELECT COALESCE(SUM(amount), 0)::bigint AS bet, COALESCE(SUM(payout), 0)::bigint AS payout FROM luck_bets WHERE round_id = $1 AND user_id = $2`, [round.id, userId]);
      my = { bet: Number(m[0].bet), payout: Number(m[0].payout) };
    }
    const { rows: meRow } = await client.query(`SELECT display_name, avatar_url FROM users WHERE id = $1`, [userId]);
    return {
      me: { displayName: meRow[0].display_name, avatarUrl: meRow[0].avatar_url },
      coins: info.coins,
      level: info.level,
      slots: SLOTS,
      wheel: WHEEL,
      chips: CHIPS,
      maxBetRound: Number(settings.luck_max_bet_round),
      round: {
        id: Number(round.id),
        phase,
        betLeft: Math.max(0, Math.ceil((betUntil - now) / 1000)),
        spinLeft: Math.max(0, Math.ceil((betUntil + SPIN_SECONDS * 1000 - now) / 1000)),
        endsLeft: Math.max(0, Math.ceil((endsAt - now) / 1000)),
        result: phase === 'bet' ? null : round.result,
        bonus: phase === 'bet' ? [] : bonusOf(round.bonus || 0),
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
      console.error('luck notice', e.message);
    }
  }
}

async function bet(userId, slot, amount, liveId) {
  if (!Number.isInteger(slot) || slot < 0 || slot >= SLOTS.length) throw badRequest('Kotak tidak valid');
  if (!CHIPS.includes(amount)) throw badRequest('Jumlah taruhan tidak valid');
  const notices = [];
  const out = await db.tx(async (client) => {
    const settings = await getSettings(client);
    const info = await userInfo(client, userId, settings);
    assertAllowed(settings, info);
    const round = await ensureRound(client, settings, notices);
    if (new Date(round.server_now).getTime() >= new Date(round.bet_until).getTime()) throw new ApiError(409, 'BET_CLOSED', 'Taruhan sudah ditutup');
    await wallet.lockUsers(client, [userId]);
    const { rows: mine } = await client.query(`SELECT COALESCE(SUM(amount), 0)::bigint AS total FROM luck_bets WHERE round_id = $1 AND user_id = $2`, [round.id, userId]);
    if (Number(mine[0].total) + amount > Number(settings.luck_max_bet_round)) throw new ApiError(409, 'BET_LIMIT', 'Batas taruhan ronde ini tercapai');
    const { rows: totals } = await client.query(`SELECT slot, SUM(amount)::bigint AS total FROM luck_bets WHERE round_id = $1 GROUP BY slot`, [round.id]);
    const tot = SLOTS.map((_, i) => Number((totals.find((x) => Number(x.slot) === i) || {}).total || 0));
    tot[slot] += amount;
    // pembayaran terburuk bagi bandar: hasil terberat di antara semua kemungkinan (termasuk bonus)
    const worst = Math.max(...OUTCOMES.map((o) => [o.result, ...o.bonus].reduce((a, s) => a + Math.floor(tot[s] * SLOTS[s].mult), 0)));
    if (worst > Number(settings.luck_max_exposure)) throw new ApiError(409, 'SLOT_FULL', 'Kotak ini penuh untuk ronde ini, pilih kotak lain');
    const coins = await wallet.debitCoins(client, userId, amount, 'luck_bet', { type: 'luck', id: Number(round.id) });
    // room live tempat bermain (opsional; hanya dipakai untuk pengumuman kemenangan)
    let live = null;
    if (Number.isInteger(liveId) && liveId > 0) {
      const { rows } = await client.query(`SELECT 1 FROM live_streams WHERE id = $1 AND status = 'live'`, [liveId]);
      if (rows.length) live = liveId;
    }
    await client.query(`INSERT INTO luck_bets (round_id, user_id, slot, amount, live_id) VALUES ($1, $2, $3, $4, $5)`, [round.id, userId, slot, amount, live]);
    return { coins };
  });
  flush(notices);
  return out;
}

module.exports = { SLOTS, WHEEL, CHIPS, OUTCOMES, state, bet };
