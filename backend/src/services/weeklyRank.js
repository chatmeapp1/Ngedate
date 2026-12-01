const db = require('../db');
const { getSettings } = require('./settings');
const wallet = require('./wallet');
const checkin = require('./checkin');
const { notify } = require('./notifications');
const { badRequest } = require('../lib/errors');

/**
 * Hadiah peringkat mingguan. Minggu = Senin-Minggu (WIB). Setelah minggu berakhir, 3 pengirim gift terbesar (koin dibelanjakan)
 * dan 3 host berpenghasilan terbesar (diamond chat, gift, kartu gratis, media) mendapat hadiah yang diatur admin.
 * Pembagian sekali per minggu per jenis (tabel weekly_rank_runs), aman dijalankan berulang.
 */
const INCOME = ['chat_income', 'gift_income', 'free_card_income', 'media_income'];
const WEEK_START_SQL = `date_trunc('week', now() AT TIME ZONE 'Asia/Jakarta')::date`;

/** Parse satu baris hadiah ("frame:1:7, cards:5") untuk jenis tertentu; lempar error bila tidak valid. */
function parseTokens(text, type) {
  const tokens = String(text ?? '').split(/[,;]+/).map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (!tokens.length) throw badRequest('Hadiah kosong');
  return tokens.map((t) => {
    const p = t.split(':');
    const n = (x) => (/^\d+$/.test(x) ? Number(x) : NaN);
    if (type === 'senders') {
      if (p[0] === 'coins' && p.length === 2 && n(p[1]) >= 1 && n(p[1]) <= 1e7) return { type: 'coins', amount: n(p[1]) };
      if (p[0] === 'cards' && p.length === 2 && n(p[1]) >= 1 && n(p[1]) <= 100) return { type: 'cards', amount: n(p[1]) };
      if (p[0] === 'frame' && p.length === 3 && n(p[1]) >= 1 && n(p[1]) <= 2 && n(p[2]) >= 1 && n(p[2]) <= 30) return { type: 'frame', frame: n(p[1]), days: n(p[2]) };
      throw badRequest(`Hadiah pengirim "${t}" tidak valid. Pakai coins:N, cards:N, atau frame:MODEL(1-2):HARI`);
    }
    if (p[0] === 'diamonds' && p.length === 2 && n(p[1]) >= 1 && n(p[1]) <= 1e7) return { type: 'diamonds', amount: n(p[1]) };
    throw badRequest(`Hadiah host "${t}" tidak valid. Pakai diamonds:N`);
  });
}

const describe = (r) =>
  r.type === 'coins' ? `${r.amount.toLocaleString('id-ID')} koin` : r.type === 'cards' ? `${r.amount} kartu pesan gratis` : r.type === 'frame' ? `bingkai avatar model ${r.frame} (${r.days} hari)` : `${r.amount.toLocaleString('id-ID')} diamond`;

function prizesOf(settings) {
  const out = { senders: [], hosts: [] };
  for (const type of ['senders', 'hosts']) {
    for (let rank = 1; rank <= 3; rank++) {
      const text = String(settings[`weekly_rank_${type}_${rank}`] || '').trim();
      out[type].push({ rank, text, rewards: text ? parseTokens(text, type) : [] });
    }
  }
  return out;
}

/** Dua batas waktu (timestamptz) satu minggu yang mulai pada weekStart (YYYY-MM-DD, hari Senin WIB). */
const RANGE = `($1::date::timestamp AT TIME ZONE 'Asia/Jakarta')`;

async function topSenders(client, weekStart) {
  const { rows } = await client.query(
    `WITH spent AS (
       SELECT m.sender_id AS user_id, m.price AS amount, m.created_at AS at FROM messages m WHERE m.type = 'gift'
       UNION ALL SELECT mu.user_id, mu.paid, mu.created_at FROM media_unlocks mu WHERE mu.paid > 0
       UNION ALL SELECT lg.user_id, lg.coins, lg.created_at FROM live_gift_log lg
     )
     SELECT u.id, SUM(s.amount)::bigint AS score
     FROM spent s JOIN users u ON u.id = s.user_id
     WHERE u.status = 'active' AND u.role = 'user' AND s.at >= ${RANGE} AND s.at < ${RANGE} + interval '7 days'
     GROUP BY u.id ORDER BY score DESC, u.id LIMIT 3`,
    [weekStart]
  );
  return rows.map((r) => ({ id: Number(r.id), score: Number(r.score) }));
}

async function topHosts(client, weekStart) {
  const { rows } = await client.query(
    `SELECT u.id, SUM(l.amount)::bigint AS score
     FROM ledger l JOIN users u ON u.id = l.user_id
     WHERE l.currency = 'diamond' AND l.amount > 0 AND l.reason = ANY($2::text[])
       AND u.role = 'host' AND u.status = 'active' AND u.host_status = 'approved'
       AND l.created_at >= ${RANGE} AND l.created_at < ${RANGE} + interval '7 days'
     GROUP BY u.id ORDER BY score DESC, u.id LIMIT 3`,
    [weekStart, INCOME]
  );
  return rows.map((r) => ({ id: Number(r.id), score: Number(r.score) }));
}

async function grantReward(client, type, userId, rewards, weekStart, rank) {
  for (const r of rewards) {
    const ref = { type: 'weekly_rank', note: `Peringkat ${rank} minggu ${weekStart}` };
    if (r.type === 'coins') await wallet.creditCoins(client, userId, r.amount, 'weekly_rank_reward', ref);
    else if (r.type === 'diamonds') await wallet.creditDiamonds(client, userId, r.amount, 'weekly_rank_reward', ref);
    else await checkin.grant(client, userId, r, 0);
  }
}

/** Bagikan hadiah minggu yang mulai pada weekStart untuk satu jenis. Mengembalikan jumlah pemenang (null bila sudah pernah dibagikan). */
async function finalizeType(type, weekStart) {
  const settings = await getSettings(db);
  const prizes = prizesOf(settings)[type];
  const min = Number(settings[`weekly_rank_min_${type}`]) || 0;
  const winners = await db.tx(async (client) => {
    const run = await client.query(`INSERT INTO weekly_rank_runs (week_start, type) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING 1`, [weekStart, type]);
    if (!run.rowCount) return null;
    const top = type === 'senders' ? await topSenders(client, weekStart) : await topHosts(client, weekStart);
    const out = [];
    for (let i = 0; i < top.length; i++) {
      const prize = prizes[i];
      if (!prize || !prize.rewards.length || top[i].score < min) continue;
      await grantReward(client, type, top[i].id, prize.rewards, weekStart, i + 1);
      await client.query(`INSERT INTO weekly_rank_rewards (week_start, type, rank, user_id, score, reward) VALUES ($1, $2, $3, $4, $5, $6)`, [weekStart, type, i + 1, top[i].id, top[i].score, prize.text]);
      out.push({ rank: i + 1, userId: top[i].id, text: prize.rewards.map(describe).join(' + ') });
    }
    return out;
  });
  for (const w of winners || []) {
    await notify(w.userId, 'rank', `Juara ${w.rank} peringkat mingguan!`, `Selamat! Kamu peringkat ${w.rank} ${type === 'hosts' ? 'host' : 'pengirim gift'} minggu lalu. Hadiah: ${w.text}.`);
  }
  return winners ? winners.length : null;
}

/** Awal (Senin) minggu lalu menurut WIB, format YYYY-MM-DD. */
async function lastWeekStart(client = db) {
  const { rows } = await client.query(`SELECT (${WEEK_START_SQL} - 7)::text AS d`);
  return rows[0].d;
}

/** Bagikan hadiah minggu lalu untuk kedua jenis bila belum (dipanggil berkala oleh job). */
async function runLastWeek(weekStartOverride = null) {
  const settings = await getSettings(db);
  if (!Number(settings.weekly_rank_enabled)) return { weekStart: null, senders: null, hosts: null };
  const weekStart = weekStartOverride || (await lastWeekStart());
  return { weekStart, senders: await finalizeType('senders', weekStart), hosts: await finalizeType('hosts', weekStart) };
}

/** Info untuk app: daftar hadiah, sisa waktu minggu ini, dan juara minggu lalu. */
async function info() {
  const settings = await getSettings(db);
  const prizes = prizesOf(settings);
  const { rows: t } = await db.query(`SELECT ((${WEEK_START_SQL} + 7)::timestamp AT TIME ZONE 'Asia/Jakarta') AS ends_at`);
  const ws = await lastWeekStart();
  const { rows } = await db.query(
    `SELECT r.type, r.rank, r.score, r.reward, u.id, u.display_name, u.avatar_url
     FROM weekly_rank_rewards r JOIN users u ON u.id = r.user_id WHERE r.week_start = $1 ORDER BY r.type, r.rank`,
    [ws]
  );
  const fmt = (list) => list.map((p) => ({ rank: p.rank, text: p.rewards.map(describe).join(' + ') }));
  return {
    enabled: !!Number(settings.weekly_rank_enabled),
    endsAt: t[0].ends_at,
    minSenders: Number(settings.weekly_rank_min_senders) || 0,
    minHosts: Number(settings.weekly_rank_min_hosts) || 0,
    prizes: { senders: fmt(prizes.senders), hosts: fmt(prizes.hosts) },
    lastWeek: {
      weekStart: ws,
      winners: rows.map((r) => ({ type: r.type, rank: r.rank, score: Number(r.score), user: { id: Number(r.id), displayName: r.display_name, avatarUrl: r.avatar_url } })),
    },
  };
}

module.exports = { parseTokens, describe, prizesOf, finalizeType, runLastWeek, lastWeekStart, info };
