const db = require('../db');

/**
 * Ringkasan pendapatan diamond host (hari WIB, minggu Senin-Minggu).
 * Sumber: ledger diamond yang positif, dikelompokkan: chat (pesan + kartu gratis), gift, media privat, bonus (gaji pokok + tugas).
 */
const GROUPS = {
  chat: ['chat_income', 'free_card_income'],
  gift: ['gift_income'],
  media: ['media_income'],
  bonus: ['salary_reward', 'task_reward', 'weekly_rank_reward'],
};
const ALL = Object.values(GROUPS).flat();
const DAY = `((l.created_at AT TIME ZONE 'Asia/Jakarta')::date)`;
const TODAY = `(now() AT TIME ZONE 'Asia/Jakarta')::date`;

async function summary(hostId) {
  const { rows: bal } = await db.query(`SELECT diamonds FROM users WHERE id = $1`, [hostId]);
  // Total per periode dan kelompok
  const { rows } = await db.query(
    `SELECT l.reason,
       COALESCE(SUM(l.amount) FILTER (WHERE ${DAY} = ${TODAY}), 0) AS today,
       COALESCE(SUM(l.amount) FILTER (WHERE ${DAY} >= date_trunc('week', now() AT TIME ZONE 'Asia/Jakarta')::date), 0) AS week,
       COALESCE(SUM(l.amount) FILTER (WHERE ${DAY} >= date_trunc('month', now() AT TIME ZONE 'Asia/Jakarta')::date), 0) AS month,
       COALESCE(SUM(l.amount), 0) AS total
     FROM ledger l WHERE l.user_id = $1 AND l.currency = 'diamond' AND l.amount > 0 AND l.reason = ANY($2::text[])
     GROUP BY l.reason`,
    [hostId, ALL]
  );
  const periods = { today: 0, week: 0, month: 0, total: 0 };
  const byGroup = {};
  for (const g of Object.keys(GROUPS)) byGroup[g] = { today: 0, week: 0, month: 0, total: 0 };
  for (const r of rows) {
    const g = Object.keys(GROUPS).find((k) => GROUPS[k].includes(r.reason));
    for (const p of Object.keys(periods)) {
      periods[p] += Number(r[p]);
      byGroup[g][p] += Number(r[p]);
    }
  }
  // 7 hari terakhir: diamond + durasi live
  const { rows: days } = await db.query(
    `WITH d AS (SELECT generate_series(${TODAY} - 6, ${TODAY}, interval '1 day')::date AS day)
     SELECT d.day::text AS day,
       COALESCE((SELECT SUM(l.amount) FROM ledger l WHERE l.user_id = $1 AND l.currency = 'diamond' AND l.amount > 0
                 AND l.reason = ANY($2::text[]) AND ${DAY} = d.day), 0) AS diamonds,
       COALESCE((SELECT SUM(EXTRACT(EPOCH FROM (COALESCE(s.ended_at, now()) - s.started_at)))
                 FROM live_streams s WHERE s.host_id = $1 AND s.started_at IS NOT NULL
                 AND ((s.started_at AT TIME ZONE 'Asia/Jakarta')::date) = d.day), 0)::int AS live_seconds
     FROM d ORDER BY d.day`,
    [hostId, ALL]
  );
  const daily = days.map((r) => ({ day: r.day, diamonds: Number(r.diamonds), liveSeconds: Number(r.live_seconds) }));
  return {
    balance: Number(bal[0] ? bal[0].diamonds : 0),
    ...periods,
    groups: byGroup,
    daily,
    liveSecondsToday: daily[daily.length - 1].liveSeconds,
    liveSecondsWeek: daily.reduce((a, x) => a + x.liveSeconds, 0),
  };
}

module.exports = { summary };
