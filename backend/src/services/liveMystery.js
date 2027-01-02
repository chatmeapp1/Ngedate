/**
 * Host Misteri.
 * Host memulai misteri saat live dengan target koin room. Penonton melihat video host dipixel dan nama/foto host
 * disembunyikan. Semua gift (semua penonton) sejak misteri dimulai menambah progres; wajah terbuka bertahap
 * 20/40/60/80/100%. Saat 100% misteri selesai, identitas host tampil, dan penyumbang terbesar diumumkan.
 * Satu misteri per siaran: setelah terbuka, live berlanjut normal.
 */
const db = require('../db');
const realtime = require('../realtime');
const { getSettings } = require('./settings');
const { badRequest, notFound, forbidden, conflict } = require('../lib/errors');

const STAGES = 5;
const MASK_NAME = 'Host Misteri ❓';

/** Misteri sedang berjalan (belum terbuka) pada baris live_streams ini? */
const active = (s) => !!(s && s.mystery_target && s.mystery_started_at && !s.mystery_revealed_at && s.status !== 'ended');

/** Samarkan data host (hostBrief / kartu) selama misteri berjalan. */
function maskHost(h) {
  return { ...h, displayName: MASK_NAME, username: null, avatarUrl: null, verified: false, countryCode: null, checkinFrame: 0, bio: null, age: null, tags: [], mystery: true };
}

async function progressOf(client, s) {
  if (!s.mystery_started_at) return 0;
  const { rows } = await client.query(`SELECT COALESCE(SUM(coins), 0) AS c FROM live_gift_log WHERE stream_id = $1 AND created_at >= $2`, [s.id, s.mystery_started_at]);
  return Number(rows[0].c);
}

const stageOf = (progress, target) => Math.min(STAGES, Math.floor((progress * STAGES) / target));

/** Info misteri untuk layar room (null bila tidak pernah dimulai di siaran ini). */
async function info(s, client = db) {
  if (!s.mystery_target || !s.mystery_started_at) return null;
  const target = Number(s.mystery_target);
  const revealed = !!s.mystery_revealed_at;
  const progress = revealed ? target : Math.min(target, await progressOf(client, s));
  return { target, progress, stage: revealed ? STAGES : Number(s.mystery_stage || 0), stages: STAGES, revealed };
}

async function loadStream(client, id, lock = false) {
  const { rows } = await client.query(`SELECT * FROM live_streams WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id]);
  return rows[0] || null;
}

async function topContributor(client, s) {
  const { rows } = await client.query(
    `SELECT l.user_id, u.display_name, SUM(l.coins) AS c FROM live_gift_log l JOIN users u ON u.id = l.user_id
     WHERE l.stream_id = $1 AND l.created_at >= $2 GROUP BY l.user_id, u.display_name ORDER BY c DESC, l.user_id LIMIT 1`,
    [s.id, s.mystery_started_at]
  );
  return rows.length ? { id: Number(rows[0].user_id), displayName: rows[0].display_name, coins: Number(rows[0].c) } : null;
}

/** Baris sistem di obrolan room (lewat buffer obrolan live). */
function systemChat(id, body) {
  try {
    require('./live').pushSystemChat(id, body);
  } catch (e) {
    console.warn('[mystery] chat', e.message);
  }
}

async function hostPublic(hostId) {
  const { rows } = await db.query(`SELECT display_name, avatar_url, verified, country_code FROM users WHERE id = $1`, [hostId]);
  const u = rows[0] || {};
  return { id: Number(hostId), displayName: u.display_name, avatarUrl: u.avatar_url, verified: !!u.verified, countryCode: u.country_code || null };
}

/** Host memulai misteri. */
async function start(hostId, id, body) {
  const st = await getSettings(db);
  const min = Number(st.mystery_target_min) || 1;
  const max = Number(st.mystery_target_max) || 100000000;
  const target = Math.round(Number(body && body.target));
  if (!Number.isSafeInteger(target) || target < min || target > max) throw badRequest(`Target harus antara ${min.toLocaleString('id-ID')} dan ${max.toLocaleString('id-ID')} koin`, 'BAD_TARGET');
  const out = await db.tx(async (client) => {
    const s = await loadStream(client, id, true);
    if (!s) throw notFound('Siaran tidak ditemukan');
    if (Number(s.host_id) !== hostId) throw forbidden('Hanya host siaran ini');
    if (s.status !== 'live') throw conflict('Siaran tidak sedang berlangsung', 'NOT_LIVE');
    if (s.mystery_started_at) throw conflict('Misteri hanya bisa dimulai sekali per siaran', 'MYSTERY_USED');
    const { rows: pk } = await client.query(`SELECT 1 FROM live_pk WHERE (a_stream_id = $1 OR b_stream_id = $1) AND (status = 'active' OR (status = 'invited' AND invite_until > now())) LIMIT 1`, [id]);
    if (pk.length) throw conflict('Tidak bisa memulai misteri saat Battle PK', 'PK_BUSY');
    const { rows } = await client.query(`UPDATE live_streams SET mystery_target = $2, mystery_started_at = now(), mystery_stage = 0 WHERE id = $1 RETURNING *`, [id, target]);
    return rows[0];
  });
  const i = await info(out);
  realtime.emitLive(Number(id), 'live:mystery', { id: Number(id), ...i, host: null });
  systemChat(Number(id), `🎭 Host Misteri dimulai! Kirim gift bersama untuk membuka wajah host (target ${target.toLocaleString('id-ID')} koin)`);
  return i;
}

/** Host membuka misteri lebih awal. */
async function revealNow(hostId, id) {
  const s = await loadStream(db, id);
  if (!s) throw notFound('Siaran tidak ditemukan');
  if (Number(s.host_id) !== hostId) throw forbidden('Hanya host siaran ini');
  if (!active(s)) throw conflict('Misteri tidak sedang berjalan', 'NO_MYSTERY');
  return reveal(s, true);
}

async function reveal(s, early = false) {
  const { rows } = await db.query(`UPDATE live_streams SET mystery_stage = $2, mystery_revealed_at = now() WHERE id = $1 AND mystery_revealed_at IS NULL RETURNING *`, [s.id, STAGES]);
  if (!rows.length) return info(s);
  const s2 = rows[0];
  const top = early ? null : await topContributor(db, s2);
  const i = await info(s2);
  const host = await hostPublic(s2.host_id);
  realtime.emitLive(Number(s2.id), 'live:mystery', { id: Number(s2.id), ...i, host, top });
  systemChat(Number(s2.id), early ? `🎭 Host membuka misterinya: ${host.displayName}!` : `🎉 Misteri terbuka 100%! Ini dia ${host.displayName}${top ? ` · 👑 Pembuka Misteri: ${top.displayName}` : ''}`);
  return i;
}

/** Dipanggil setelah gift terkirim: perbarui progres, naikkan tahap, buka bila 100%. */
async function afterGift(id) {
  const s = await loadStream(db, id);
  if (!active(s)) return null;
  const target = Number(s.mystery_target);
  const progress = await progressOf(db, s);
  const stage = stageOf(progress, target);
  if (stage >= STAGES) return reveal(s);
  if (stage > Number(s.mystery_stage)) {
    const { rowCount } = await db.query(`UPDATE live_streams SET mystery_stage = $2 WHERE id = $1 AND mystery_stage < $2 AND mystery_revealed_at IS NULL`, [id, stage]);
    if (rowCount) systemChat(Number(id), `🎭 Misteri terbuka ${stage * 20}%!`);
  }
  const i = { target, progress, stage: Math.max(stage, Number(s.mystery_stage)), stages: STAGES, revealed: false };
  realtime.emitLive(Number(id), 'live:mystery', { id: Number(id), ...i, host: null });
  return i;
}

/** Host-host yang sedang dalam misteri (untuk menyamarkan kartu beranda). */
async function activeHostIds(hostIds) {
  const ids = [...new Set((hostIds || []).map(Number).filter(Number.isFinite))];
  if (!ids.length) return new Set();
  const { rows } = await db.query(
    `SELECT host_id FROM live_streams WHERE status = 'live' AND mystery_started_at IS NOT NULL AND mystery_revealed_at IS NULL AND host_id = ANY($1::bigint[])`,
    [ids]
  );
  return new Set(rows.map((r) => Number(r.host_id)));
}

module.exports = { active, maskHost, info, start, revealNow, afterGift, activeHostIds, MASK_NAME, STAGES };
