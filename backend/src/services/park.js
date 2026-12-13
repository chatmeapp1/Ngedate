const crypto = require('crypto');
const db = require('../db');
const wallet = require('./wallet');
const { getSettings } = require('./settings');
const { levelOf } = require('./membership');
const { ApiError, badRequest } = require('../lib/errors');

/**
 * Game "Taman": roda 8 slot (4 tumbuhan, 4 hewan). Ronde bergulir global: taruhan dibuka park_bet_seconds detik,
 * lalu roda berputar (SPIN_SECONDS) dan hasil tampil (RESULT_SECONDS). Hasil diundi server saat taruhan ditutup.
 * Peluang tiap slot sebanding dengan 1/pengali, jadi nilai kembali (RTP) sama di semua slot: 1 / sum(1/pengali) = 97,2%.
 * Ronde dihitung malas (dari waktu di database): tidak ada pengatur waktu yang harus berjalan.
 */
const SLOTS = [
  { key: 'sheep', mult: 45 },
  { key: 'boar', mult: 25 },
  { key: 'cat', mult: 15 },
  { key: 'dog', mult: 10 },
  { key: 'sunflower', mult: 5 },
  { key: 'clover', mult: 5 },
  { key: 'hibiscus', mult: 5 },
  { key: 'lily', mult: 5 },
];
const CHIPS = [500, 1000, 5000, 10000, 50000];
const SPIN_SECONDS = 5;
const RESULT_SECONDS = 5;
const LOCK_KEY = 7210001;

const WEIGHTS = SLOTS.map((s) => 1 / s.mult);
const WEIGHT_SUM = WEIGHTS.reduce((a, b) => a + b, 0);

function draw() {
  const r = (crypto.randomInt(0, 1_000_000_000) / 1_000_000_000) * WEIGHT_SUM;
  let acc = 0;
  for (let i = 0; i < SLOTS.length; i++) {
    acc += WEIGHTS[i];
    if (r < acc) return i;
  }
  return SLOTS.length - 1;
}

/** Selesaikan ronde yang taruhannya sudah ditutup (undi hasil, bayar pemenang). Aman dipanggil berulang. */
async function settleDue(client, settings, notices) {
  const { rows } = await client.query(`SELECT id FROM park_rounds WHERE NOT settled AND bet_until <= now() ORDER BY id FOR UPDATE`);
  for (const r of rows) {
    const result = draw();
    await client.query(`UPDATE park_rounds SET result = $2, settled = true WHERE id = $1`, [r.id, result]);
    const { rows: wins } = await client.query(`SELECT id, user_id, amount FROM park_bets WHERE round_id = $1 AND slot = $2`, [r.id, result]);
    for (const w of wins) {
      const payout = Number(w.amount) * SLOTS[result].mult;
      await wallet.lockUsers(client, [w.user_id]);
      await wallet.creditCoins(client, Number(w.user_id), payout, 'park_win', { type: 'park', id: Number(r.id) });
      await client.query(`UPDATE park_bets SET payout = $2 WHERE id = $1`, [w.id, payout]);
    }
    // Kemenangan besar diumumkan hanya di room tempat pemain memasang taruhan
    const min = Number(settings.park_win_notify_min);
    if (min > 0 && wins.length) {
      const { rows: big } = await client.query(
        `SELECT b.live_id, b.user_id, u.display_name, u.avatar_url, SUM(b.payout)::bigint AS payout
           FROM park_bets b JOIN users u ON u.id = b.user_id
          WHERE b.round_id = $1 AND b.payout > 0 AND b.live_id IS NOT NULL
          GROUP BY b.live_id, b.user_id, u.display_name, u.avatar_url HAVING SUM(b.payout) >= $2`,
        [r.id, min]
      );
      for (const b of big) notices.push({ roundId: Number(r.id), liveId: Number(b.live_id), userId: Number(b.user_id), displayName: b.display_name, avatarUrl: b.avatar_url, coins: Number(b.payout) });
    }
  }
}

/** Pastikan ada ronde yang sedang berjalan; kembalikan barisnya. Dipanggil di dalam transaksi. */
async function ensureRound(client, settings, notices = []) {
  await client.query(`SELECT pg_advisory_xact_lock($1)`, [LOCK_KEY]);
  await settleDue(client, settings, notices);
  const { rows } = await client.query(`SELECT *, now() AS server_now FROM park_rounds WHERE ends_at > now() ORDER BY id DESC LIMIT 1`);
  if (rows.length) return rows[0];
  const bet = Math.max(10, Number(settings.park_bet_seconds) || 25);
  const { rows: created } = await client.query(
    `INSERT INTO park_rounds (bet_until, ends_at) VALUES (now() + make_interval(secs => $1), now() + make_interval(secs => $2)) RETURNING *, now() AS server_now`,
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
  if (!Number(settings.park_enabled)) throw new ApiError(403, 'PARK_OFF', 'Game sedang tidak aktif');
  if (info.role !== 'user') throw new ApiError(403, 'PARK_ROLE', 'Game hanya untuk penonton');
  if (info.level < Number(settings.game_min_level)) throw new ApiError(403, 'LEVEL_TOO_LOW', `Game terbuka mulai level ${settings.game_min_level}`);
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
    const { rows: mine } = await client.query(`SELECT slot, SUM(amount)::bigint AS amount FROM park_bets WHERE round_id = $1 AND user_id = $2 GROUP BY slot`, [round.id, userId]);
    const { rows: hist } = await client.query(`SELECT id, result FROM park_rounds WHERE settled AND id <> $1 ORDER BY id DESC LIMIT 12`, [round.id]);
    const { rows: prev } = await client.query(
      `SELECT r.id, r.result, COALESCE(SUM(b.amount), 0)::bigint AS bet, COALESCE(SUM(b.payout), 0)::bigint AS payout
         FROM park_rounds r LEFT JOIN park_bets b ON b.round_id = r.id AND b.user_id = $2
        WHERE r.settled AND r.id < $1 GROUP BY r.id ORDER BY r.id DESC LIMIT 1`,
      [round.id, userId]
    );
    const { rows: today } = await client.query(
      `SELECT COALESCE(SUM(payout - amount), 0)::bigint AS net FROM park_bets WHERE user_id = $1
         AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta')`,
      [userId]
    );
    // Hasil ronde ini (setelah taruhan ditutup): peringkat pemenang dan taruhan/perolehan pengguna ini
    let winners = [];
    let my = { bet: 0, payout: 0 };
    if (phase !== 'bet') {
      const { rows: w } = await client.query(
        `SELECT u.id, u.display_name, u.avatar_url, SUM(b.payout)::bigint AS payout
           FROM park_bets b JOIN users u ON u.id = b.user_id
          WHERE b.round_id = $1 AND b.payout > 0 GROUP BY u.id ORDER BY payout DESC, u.id LIMIT 5`,
        [round.id]
      );
      winners = w.map((r) => ({ id: Number(r.id), displayName: r.display_name, avatarUrl: r.avatar_url, payout: Number(r.payout) }));
      const { rows: m } = await client.query(`SELECT COALESCE(SUM(amount), 0)::bigint AS bet, COALESCE(SUM(payout), 0)::bigint AS payout FROM park_bets WHERE round_id = $1 AND user_id = $2`, [round.id, userId]);
      my = { bet: Number(m[0].bet), payout: Number(m[0].payout) };
    }
    return {
      coins: info.coins,
      level: info.level,
      slots: SLOTS,
      chips: CHIPS,
      maxBetRound: Number(settings.park_max_bet_round),
      maxSlots: Number(settings.park_max_slots) || SLOTS.length,
      round: {
        id: Number(round.id),
        phase,
        betLeft: Math.max(0, Math.ceil((betUntil - now) / 1000)),
        spinLeft: Math.max(0, Math.ceil((betUntil + SPIN_SECONDS * 1000 - now) / 1000)),
        endsLeft: Math.max(0, Math.ceil((endsAt - now) / 1000)),
        result: phase === 'bet' ? null : round.result,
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
  if (!Number.isInteger(slot) || slot < 0 || slot >= SLOTS.length) throw badRequest('Slot tidak valid');
  if (!CHIPS.includes(amount)) throw badRequest('Jumlah taruhan tidak valid');
  const notices = [];
  const out = await db.tx(async (client) => {
    const settings = await getSettings(client);
    const info = await userInfo(client, userId, settings);
    assertAllowed(settings, info);
    const round = await ensureRound(client, settings, notices);
    if (new Date(round.server_now).getTime() >= new Date(round.bet_until).getTime()) throw new ApiError(409, 'BET_CLOSED', 'Taruhan sudah ditutup');
    await wallet.lockUsers(client, [userId]);
    const { rows: mine } = await client.query(`SELECT COALESCE(SUM(amount), 0)::bigint AS total FROM park_bets WHERE round_id = $1 AND user_id = $2`, [round.id, userId]);
    // Batas jumlah gambar berbeda per ronde (supaya tidak bisa menutup semua slot)
    const maxSlots = Number(settings.park_max_slots) || SLOTS.length;
    const { rows: used } = await client.query(`SELECT DISTINCT slot FROM park_bets WHERE round_id = $1 AND user_id = $2`, [round.id, userId]);
    if (!used.some((x) => Number(x.slot) === slot) && used.length >= maxSlots) throw new ApiError(409, 'SLOT_LIMIT', `Maksimal ${maxSlots} gambar per ronde`);
    if (Number(mine[0].total) + amount > Number(settings.park_max_bet_round)) throw new ApiError(409, 'BET_LIMIT', 'Batas taruhan ronde ini tercapai');
    const { rows: slotTotal } = await client.query(`SELECT COALESCE(SUM(amount), 0)::bigint AS total FROM park_bets WHERE round_id = $1 AND slot = $2`, [round.id, slot]);
    if ((Number(slotTotal[0].total) + amount) * SLOTS[slot].mult > Number(settings.park_max_exposure)) throw new ApiError(409, 'SLOT_FULL', 'Slot ini penuh untuk ronde ini, pilih slot lain');
    const coins = await wallet.debitCoins(client, userId, amount, 'park_bet', { type: 'park', id: Number(round.id) });
    // room live tempat bermain (opsional; hanya dipakai untuk pengumuman kemenangan)
    let live = null;
    if (Number.isInteger(liveId) && liveId > 0) {
      const { rows } = await client.query(`SELECT 1 FROM live_streams WHERE id = $1 AND status = 'live'`, [liveId]);
      if (rows.length) live = liveId;
    }
    await client.query(`INSERT INTO park_bets (round_id, user_id, slot, amount, live_id) VALUES ($1, $2, $3, $4, $5)`, [round.id, userId, slot, amount, live]);
    return { coins };
  });
  flush(notices);
  return out;
}

module.exports = { SLOTS, CHIPS, state, bet };
