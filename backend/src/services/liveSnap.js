const db = require('../db');
const realtime = require('../realtime');
const storage = require('../lib/storage');
const { getSettings } = require('./settings');
const { notFound, conflict } = require('../lib/errors');

// Permintaan foto yang belum diambil app host (cadangan bila socket host sedang putus; host membacanya lewat /live/mine)
const pending = new Set();
function takePending(streamId) {
  return pending.delete(Number(streamId));
}

const REASONS = ['manual', 'auto', 'prompt'];

/** Host mengunggah foto bukti siaran miliknya yang sedang berlangsung. */
async function add(req, hostId, streamId, reasonRaw) {
  const { rows } = await db.query(`SELECT host_id, status FROM live_streams WHERE id = $1`, [streamId]);
  if (!rows.length || Number(rows[0].host_id) !== hostId) throw notFound('Siaran tidak ditemukan');
  if (rows[0].status === 'ended') throw conflict('Siaran sudah berakhir', 'NOT_LIVE');
  const reason = REASONS.includes(reasonRaw) ? reasonRaw : 'manual';
  const saved = await storage.save(req);
  const ins = await db.query(
    `INSERT INTO live_snapshots (stream_id, host_id, url, reason) VALUES ($1, $2, $3, $4) RETURNING id, created_at`,
    [streamId, hostId, saved.url, reason]
  );
  return { id: Number(ins.rows[0].id), url: saved.url, reason, createdAt: ins.rows[0].created_at };
}

/** Daftar bukti (terbaru dulu). Bisa disaring per siaran atau per host. */
async function list({ streamId = null, hostId = null, limit = 60 } = {}) {
  const { rows } = await db.query(
    `SELECT n.id, n.stream_id, n.host_id, n.url, n.reason, n.created_at, u.display_name AS host_name, s.title
     FROM live_snapshots n
     JOIN users u ON u.id = n.host_id
     JOIN live_streams s ON s.id = n.stream_id
     WHERE ($1::bigint IS NULL OR n.stream_id = $1) AND ($2::bigint IS NULL OR n.host_id = $2)
     ORDER BY n.created_at DESC LIMIT $3`,
    [streamId, hostId, Math.min(200, Math.max(1, limit))]
  );
  return rows.map((r) => ({
    id: Number(r.id), streamId: Number(r.stream_id), hostId: Number(r.host_id), hostName: r.host_name,
    title: r.title, url: r.url, reason: r.reason, createdAt: r.created_at,
  }));
}

async function remove(id) {
  const { rows } = await db.query(`DELETE FROM live_snapshots WHERE id = $1 RETURNING url`, [id]);
  if (!rows.length) throw notFound('Foto tidak ditemukan');
  await storage.remove(rows[0].url);
}

/** Admin meminta app host mengambil foto sekarang. */
async function request(streamId) {
  const { rows } = await db.query(`SELECT host_id, status FROM live_streams WHERE id = $1`, [streamId]);
  if (!rows.length || rows[0].status === 'ended') throw notFound('Siaran tidak ditemukan atau sudah berakhir');
  pending.add(Number(streamId));
  realtime.emitTo(Number(rows[0].host_id), 'live:snapshot-request', { streamId });
  return { ok: true };
}

/** Hapus bukti yang lebih lama dari snapshot_keep_days (beserta file). */
async function cleanup() {
  const days = Number((await getSettings(db)).snapshot_keep_days);
  if (!days || days < 1) return 0;
  const { rows } = await db.query(
    `DELETE FROM live_snapshots WHERE created_at < now() - make_interval(days => $1::int) RETURNING url`, [days]
  );
  for (const r of rows) await storage.remove(r.url);
  return rows.length;
}

module.exports = { takePending, add, list, remove, request, cleanup };
