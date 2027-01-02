/**
 * Buka WhatsApp host di room live.
 * Host memasang target koin untuk siaran yang sedang berjalan (nomor WA diambil dari profil host, bisa diisi dari room).
 * Penonton yang total koin gift-nya di siaran itu (termasuk Lucky Box, dihitung dari yang dibayar) mencapai target
 * langsung mendapat nomor WA host. Nomor tidak pernah dikirim ke penonton yang belum mencapai target.
 */
const db = require('../db');
const realtime = require('../realtime');
const safety = require('./safety');
const { getSettings } = require('./settings');
const { waLink } = require('./chat');
const v = require('../lib/validate');
const { badRequest, notFound } = require('../lib/errors');

async function stream(id) {
  const { rows } = await db.query(
    `SELECT s.id, s.host_id, s.status, s.wa_target, hp.wa_number
     FROM live_streams s LEFT JOIN host_profiles hp ON hp.user_id = s.host_id WHERE s.id = $1`,
    [id]
  );
  return rows[0] || null;
}

const spentOf = async (client, id, userId) =>
  Number((await client.query(`SELECT COALESCE(SUM(coins), 0) AS c FROM live_gift_log WHERE stream_id = $1 AND user_id = $2`, [id, userId])).rows[0].c);

/** Info WA untuk layar room. Host: nomor & target. Penonton: target, koin yang sudah dikirim, dan nomor bila sudah terbuka. */
async function status(userId, id) {
  const s = await stream(id);
  if (!s) throw notFound('Siaran tidak ditemukan');
  const isHost = Number(s.host_id) === userId;
  if (!isHost && (await safety.blockerBetween(db, userId, Number(s.host_id)))) throw notFound('Siaran tidak ditemukan');
  const target = s.wa_target === null ? null : Number(s.wa_target);
  const enabled = !!(target && s.wa_number);
  if (isHost) {
    const st = await getSettings(db);
    return { host: true, enabled, target, number: s.wa_number || null, min: Number(st.wa_threshold_min), max: Number(st.wa_threshold_max) };
  }
  const spent = await spentOf(db, id, userId);
  const { rows } = await db.query(`SELECT 1 FROM live_wa_unlocks WHERE stream_id = $1 AND user_id = $2`, [id, userId]);
  const unlocked = rows.length > 0 && !!s.wa_number;
  return {
    host: false,
    enabled,
    target,
    spent,
    unlocked,
    number: unlocked ? s.wa_number : null,
    link: unlocked ? waLink(s.wa_number) : null,
  };
}

/** Kirim nomor ke penonton yang baru mencapai target (sekali per siaran). */
async function unlockIfReached(id, userId, s = null) {
  s = s || (await stream(id));
  if (!s || !s.wa_target || !s.wa_number || s.status === 'ended') return null;
  if ((await spentOf(db, id, userId)) < Number(s.wa_target)) return null;
  const { rows } = await db.query(
    `INSERT INTO live_wa_unlocks (stream_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING 1`,
    [id, userId]
  );
  if (!rows.length) return null;
  const info = { id: Number(id), number: s.wa_number, link: waLink(s.wa_number) };
  realtime.emitTo(userId, 'live:wa-unlocked', info);
  return info;
}

/**
 * Host memasang / mengubah / mematikan target. body: { target: number | null, number?: string }.
 * target kosong / 0 = mati. Penonton yang sudah mencapai target baru langsung dibuka.
 */
async function set(hostId, id, body = {}) {
  const s = await stream(id);
  if (!s || Number(s.host_id) !== hostId || s.status === 'ended') throw notFound('Siaran tidak ditemukan');
  const st = await getSettings(db);
  const off = body.target === null || body.target === undefined || body.target === '' || Number(body.target) === 0;
  const target = off ? null : v.int(body.target, 'Target koin', { min: Number(st.wa_threshold_min), max: Number(st.wa_threshold_max) });
  let number = v.str(body.number, 'Nomor WA', { max: 20, optional: true, pattern: /^\+?[0-9\s-]{9,20}$/ });
  if (number) {
    number = number.replace(/[\s-]/g, '');
    await db.query(`UPDATE host_profiles SET wa_number = $2, updated_at = now() WHERE user_id = $1`, [hostId, number]);
  }
  const finalNumber = number || s.wa_number;
  if (target && !finalNumber) throw badRequest('Isi nomor WhatsApp dulu', 'WA_NUMBER_REQUIRED');
  await db.query(`UPDATE live_streams SET wa_target = $2 WHERE id = $1`, [id, target]);
  realtime.emitLive(Number(id), 'live:wa', { id: Number(id), target });
  if (target) {
    const { rows } = await db.query(
      `SELECT user_id FROM live_gift_log WHERE stream_id = $1 GROUP BY user_id HAVING SUM(coins) >= $2`,
      [id, target]
    );
    const fresh = { ...s, wa_target: target, wa_number: finalNumber };
    for (const r of rows) await unlockIfReached(id, Number(r.user_id), fresh);
  }
  return status(hostId, id);
}

module.exports = { status, set, unlockIfReached };
