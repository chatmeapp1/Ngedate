const db = require('../db');
const config = require('../config');
const realtime = require('../realtime');
const safety = require('./safety');
const { getSettings } = require('./settings');
const { badRequest, notFound, conflict, forbidden, ApiError } = require('../lib/errors');

const live = () => require('./live'); // hindari impor melingkar (live.js memakai pk.js)

const BASE = `
  SELECT p.*, sa.public_id AS a_channel, sb.public_id AS b_channel, sa.provider AS a_provider, sb.provider AS b_provider,
         ua.display_name AS a_name, ua.avatar_url AS a_avatar, ub.display_name AS b_name, ub.avatar_url AS b_avatar
  FROM live_pk p
  JOIN live_streams sa ON sa.id = p.a_stream_id JOIN live_streams sb ON sb.id = p.b_stream_id
  JOIN users ua ON ua.id = p.a_host_id JOIN users ub ON ub.id = p.b_host_id`;

async function loadPk(id, client = db) {
  const { rows } = await client.query(`${BASE} WHERE p.id = $1`, [id]);
  return rows[0] || null;
}

async function activeOf(streamId, client = db) {
  const { rows } = await client.query(`${BASE} WHERE p.status = 'active' AND (p.a_stream_id = $1 OR p.b_stream_id = $1) LIMIT 1`, [streamId]);
  return rows[0] || null;
}

async function top(pkId, streamId) {
  const { rows } = await db.query(
    `SELECT s.user_id, s.coins, u.display_name, u.avatar_url FROM live_pk_support s JOIN users u ON u.id = s.user_id
     WHERE s.pk_id = $1 AND s.stream_id = $2 ORDER BY s.coins DESC LIMIT 3`,
    [pkId, streamId]
  );
  return rows.map((r) => ({ id: Number(r.user_id), name: r.display_name, avatarUrl: r.avatar_url, coins: Number(r.coins) }));
}

/**
 * Keadaan PK dari sudut pandang sebuah room: left = room itu sendiri, right = lawan.
 * withAgora: sertakan token (Agora/LiveKit) untuk menonton channel lawan (khusus detail siaran).
 */
async function view(p, streamId, viewerId = null, withAgora = false) {
  const isA = Number(p.a_stream_id) === Number(streamId);
  const mine = isA ? 'a' : 'b';
  const other = isA ? 'b' : 'a';
  const side = (k) => ({
    streamId: Number(p[`${k}_stream_id`]),
    hostId: Number(p[`${k}_host_id`]),
    name: p[`${k}_name`],
    avatarUrl: p[`${k}_avatar`],
    score: Number(p[`score_${k}`]),
  });
  const left = side(mine);
  const right = side(other);
  left.top = await top(p.id, left.streamId);
  right.top = await top(p.id, right.streamId);
  if (withAgora && viewerId && p.status === 'active') {
    const room = { public_id: p[`${other}_channel`], provider: p[`${other}_provider`] };
    if ((room.provider || config.liveProvider) === 'livekit') right.livekit = require('./livekit').joinInfo(room.public_id, viewerId, false);
    else right.agora = live().agoraInfo(room, viewerId, false);
  }
  let result = null;
  if (p.status === 'ended' && p.winner) result = p.winner === 'draw' ? 'draw' : p.winner === mine ? 'win' : 'lose';
  const st = await getSettings(db);
  const hours = Number(st.pk_reward_hours) || 0;
  return {
    id: Number(p.id),
    status: p.status,
    rewardHours: result === 'win' && Number(p.score_a) + Number(p.score_b) > 0 ? hours : 0,
    endsAt: p.ends_at,
    serverNow: new Date().toISOString(),
    seconds: Number(st.pk_minutes) * 60,
    left,
    right,
    result,
    assets: st.pk_assets || {},
  };
}

async function emitState(p) {
  for (const k of ['a', 'b']) {
    const sid = Number(p[`${k}_stream_id`]);
    realtime.emitLive(sid, 'live:pk', { id: sid, pk: await view(p, sid) });
  }
}

/** PK yang sedang berjalan untuk sebuah siaran (untuk detail siaran), atau null. */
async function forStream(streamId, viewerId) {
  const p = await activeOf(streamId);
  if (!p) return null;
  return view(p, streamId, viewerId, true);
}

/** Undangan masuk / keluar untuk seorang host (dipakai /live/mine). */
async function invitesFor(hostId) {
  const { rows } = await db.query(`${BASE} WHERE p.status = 'invited' AND p.invite_until > now() AND (p.a_host_id = $1 OR p.b_host_id = $1)`, [hostId]);
  let incoming = null;
  let outgoing = null;
  for (const p of rows) {
    if (Number(p.b_host_id) === hostId) incoming = { id: Number(p.id), from: { hostId: Number(p.a_host_id), name: p.a_name, avatarUrl: p.a_avatar }, expiresAt: p.invite_until };
    else outgoing = { id: Number(p.id), to: { hostId: Number(p.b_host_id), name: p.b_name, avatarUrl: p.b_avatar }, expiresAt: p.invite_until };
  }
  return { incoming, outgoing };
}

async function myStream(hostId, client = db) {
  const { rows } = await client.query(`SELECT id FROM live_streams WHERE host_id = $1 AND status = 'live'`, [hostId]);
  return rows.length ? Number(rows[0].id) : null;
}

async function busy(streamId, client = db) {
  const { rows } = await client.query(
    `SELECT 1 FROM live_pk WHERE (a_stream_id = $1 OR b_stream_id = $1) AND (status = 'active' OR (status = 'invited' AND invite_until > now())) LIMIT 1`,
    [streamId]
  );
  return rows.length > 0;
}

/** Host lain yang sedang live dan bisa diajak PK. */
async function candidates(hostId) {
  const mine = await myStream(hostId);
  if (!mine) return [];
  const { rows } = await db.query(
    `SELECT s.id, s.host_id, s.title, u.display_name, u.avatar_url FROM live_streams s JOIN users u ON u.id = s.host_id
     WHERE s.status = 'live' AND s.host_id <> $1 AND u.status = 'active' AND ${safety.notBlockedSql('u', 1)}
       AND NOT (s.mystery_started_at IS NOT NULL AND s.mystery_revealed_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM live_pk p WHERE (p.a_stream_id = s.id OR p.b_stream_id = s.id) AND (p.status = 'active' OR (p.status = 'invited' AND p.invite_until > now())))
     ORDER BY s.started_at DESC LIMIT 30`,
    [hostId]
  );
  return rows.map((r) => ({ hostId: Number(r.host_id), liveId: Number(r.id), name: r.display_name, avatarUrl: r.avatar_url, title: r.title, viewers: realtime.liveCount(Number(r.id)) }));
}

async function invite(hostId, targetHostId) {
  const st = await getSettings(db);
  if (!Number(st.pk_enabled)) throw badRequest('Battle PK sedang dimatikan', 'PK_OFF');
  if (hostId === targetHostId) throw badRequest('Tidak bisa mengajak diri sendiri');
  const a = await myStream(hostId);
  if (!a) throw conflict('Kamu harus sedang live untuk memulai PK', 'NOT_LIVE');
  const b = await myStream(targetHostId);
  if (!b) throw conflict('Host itu tidak sedang live', 'TARGET_NOT_LIVE');
  if (await safety.blockerBetween(db, hostId, targetHostId)) throw notFound('Host tidak ditemukan');
  if ((await busy(a)) || (await busy(b))) throw conflict('Salah satu host sedang dalam PK atau undangan lain', 'PK_BUSY');
  const { rows: my } = await db.query(`SELECT 1 FROM live_streams WHERE id IN ($1, $2) AND mystery_started_at IS NOT NULL AND mystery_revealed_at IS NULL`, [a, b]);
  if (my.length) throw conflict('Host yang sedang dalam mode Host Misteri tidak bisa PK', 'MYSTERY_BUSY');
  const secs = Number(st.pk_invite_seconds) || 30;
  const { rows } = await db.query(
    `INSERT INTO live_pk (a_stream_id, b_stream_id, a_host_id, b_host_id, invite_until) VALUES ($1, $2, $3, $4, now() + make_interval(secs => $5::int)) RETURNING id`,
    [a, b, hostId, targetHostId, secs]
  );
  const p = await loadPk(rows[0].id);
  realtime.emitTo(targetHostId, 'pk:invite', { id: Number(p.id), from: { hostId, name: p.a_name, avatarUrl: p.a_avatar }, expiresAt: p.invite_until });
  return { id: Number(p.id), expiresAt: p.invite_until };
}

async function respond(hostId, pkId, accept) {
  const p = await loadPk(pkId);
  if (!p || Number(p.b_host_id) !== hostId) throw notFound('Undangan tidak ditemukan');
  if (p.status !== 'invited' || new Date(p.invite_until) < new Date()) throw conflict('Undangan sudah tidak berlaku', 'INVITE_GONE');
  if (!accept) {
    await db.query(`UPDATE live_pk SET status = 'declined', ended_at = now() WHERE id = $1 AND status = 'invited'`, [pkId]);
    realtime.emitTo(Number(p.a_host_id), 'pk:declined', { id: Number(p.id), name: p.b_name });
    return { ok: true };
  }
  const st = await getSettings(db);
  const minutes = Math.max(1, Number(st.pk_minutes) || 5);
  // kedua siaran harus masih live
  const { rows: ok } = await db.query(`SELECT COUNT(*)::int AS n FROM live_streams WHERE id IN ($1, $2) AND status = 'live'`, [p.a_stream_id, p.b_stream_id]);
  if (ok[0].n < 2) throw conflict('Salah satu siaran sudah berakhir', 'NOT_LIVE');
  const { rowCount } = await db.query(
    `UPDATE live_pk SET status = 'active', started_at = now(), ends_at = now() + make_interval(mins => $2::int) WHERE id = $1 AND status = 'invited'`,
    [pkId, minutes]
  );
  if (!rowCount) throw conflict('Undangan sudah tidak berlaku', 'INVITE_GONE');
  await emitState(await loadPk(pkId));
  return { ok: true };
}

async function cancel(hostId, pkId) {
  const { rowCount } = await db.query(`UPDATE live_pk SET status = 'cancelled', ended_at = now() WHERE id = $1 AND a_host_id = $2 AND status = 'invited'`, [pkId, hostId]);
  if (!rowCount) throw notFound('Undangan tidak ditemukan');
  const p = await loadPk(pkId);
  realtime.emitTo(Number(p.b_host_id), 'pk:cancelled', { id: Number(pkId) });
  return { ok: true };
}

/** Akhiri PK dan tentukan pemenang. Aman dipanggil berulang. */
async function finish(pkId) {
  const { rows } = await db.query(
    `UPDATE live_pk SET status = 'ended', ended_at = now(),
       winner = CASE WHEN score_a > score_b THEN 'a' WHEN score_b > score_a THEN 'b' ELSE 'draw' END
     WHERE id = $1 AND status = 'active' RETURNING id`,
    [pkId]
  );
  if (!rows.length) return null;
  const p = await loadPk(pkId);
  // Hadiah pemenang: bingkai avatar "Juara PK" (model 3) sementara. Seri atau skor 0 tidak mendapat hadiah.
  const hours = Number((await getSettings(db)).pk_reward_hours) || 0;
  if (hours > 0 && p.winner !== 'draw' && Number(p.score_a) + Number(p.score_b) > 0) {
    const win = p.winner === 'a' ? p.a_host_id : p.b_host_id;
    await db.query(`UPDATE users SET checkin_frame = 3, checkin_frame_until = now() + make_interval(hours => $2::int) WHERE id = $1`, [win, hours]);
  }
  await emitState(p);
  return p;
}

async function stop(hostId, pkId) {
  const p = await loadPk(pkId);
  if (!p || (Number(p.a_host_id) !== hostId && Number(p.b_host_id) !== hostId)) throw notFound('PK tidak ditemukan');
  if (p.status !== 'active') throw conflict('PK sudah selesai', 'PK_DONE');
  await finish(pkId);
  return { ok: true };
}

/** Dipanggil saat sebuah siaran berakhir: PK yang melibatkannya ikut selesai / dibatalkan. */
async function onStreamEnd(streamId) {
  const p = await activeOf(streamId);
  if (p) await finish(Number(p.id));
  await db.query(`UPDATE live_pk SET status = 'cancelled', ended_at = now() WHERE status = 'invited' AND (a_stream_id = $1 OR b_stream_id = $1)`, [streamId]);
}

/** Dipanggil berkala: akhiri PK yang waktunya habis dan tutup undangan yang tidak dijawab. */
async function tick() {
  const { rows } = await db.query(`SELECT id FROM live_pk WHERE status = 'active' AND ends_at <= now()`);
  for (const r of rows) await finish(Number(r.id));
  await db.query(`UPDATE live_pk SET status = 'expired', ended_at = now() WHERE status = 'invited' AND invite_until <= now()`);
}

/** Batas gift harian per pengguna saat PK (0 = tanpa batas). Dicek sebelum gift dibayar. */
async function checkLimit(streamId, userId, giftId, count, lucky) {
  const st = await getSettings(db);
  const limit = Number(st.pk_user_daily_limit) || 0;
  if (!limit) return;
  const p = await activeOf(streamId);
  if (!p) return;
  let price;
  if (lucky) price = Number(lucky.price);
  else {
    const { rows } = await db.query(`SELECT price FROM gifts WHERE id = $1`, [giftId]);
    price = rows.length ? Number(rows[0].price) * count : 0;
  }
  const { rows } = await db.query(`SELECT COALESCE(SUM(coins), 0)::bigint AS used FROM live_pk_support WHERE user_id = $1 AND updated_at >= date_trunc('day', now())`, [userId]);
  if (Number(rows[0].used) + price > limit) throw new ApiError(429, 'PK_LIMIT', `Batas gift PK harian (${limit} koin) tercapai`);
}

/** Tambah skor setelah gift berhasil dibayar. */
async function addScore(streamId, userId, coins) {
  const p = await activeOf(streamId);
  if (!p || !(coins > 0)) return;
  const col = Number(p.a_stream_id) === Number(streamId) ? 'score_a' : 'score_b';
  const { rowCount } = await db.query(`UPDATE live_pk SET ${col} = ${col} + $2 WHERE id = $1 AND status = 'active' AND ends_at > now()`, [p.id, coins]);
  if (!rowCount) return;
  await db.query(
    `INSERT INTO live_pk_support (pk_id, user_id, stream_id, coins) VALUES ($1, $2, $3, $4)
     ON CONFLICT (pk_id, user_id) DO UPDATE SET coins = live_pk_support.coins + EXCLUDED.coins, updated_at = now()`,
    [p.id, userId, streamId, coins]
  );
  await emitState(await loadPk(p.id));
}

module.exports = { forStream, invitesFor, candidates, invite, respond, cancel, stop, finish, onStreamEnd, tick, checkLimit, addScore, activeOf };
