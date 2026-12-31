// Kursi tamu suara (1 kursi) di room live LiveKit: penonton minta naik, host menerima/menolak, host bisa
// membisukan atau menurunkan tamu, tamu bisa turun sendiri. Gratis.
// Izin mikrofon tamu diberikan / dicabut di server LiveKit (UpdateParticipant), jadi penonton lain tidak bisa
// mengirim suara walaupun memodifikasi app.
const db = require('../db');
const realtime = require('../realtime');
const livekit = require('./livekit');
const { ApiError, badRequest, forbidden, notFound } = require('../lib/errors');

const MAX_PENDING = 50;

const brief = (u) => ({ id: Number(u.id), username: u.username, displayName: u.display_name, avatarUrl: u.avatar_url });

async function usersBrief(ids) {
  if (!ids.length) return new Map();
  const { rows } = await db.query(`SELECT id, username, display_name, avatar_url FROM users WHERE id = ANY($1::bigint[])`, [ids]);
  return new Map(rows.map((u) => [Number(u.id), brief(u)]));
}

async function streamOf(id) {
  const { rows } = await db.query(`SELECT id, host_id, status, provider, public_id, guest_user_id, guest_muted, guest_since FROM live_streams WHERE id = $1`, [id]);
  if (!rows.length) throw notFound('Siaran tidak ditemukan');
  return rows[0];
}

function assertLiveKit(s) {
  if (s.status !== 'live') throw new ApiError(409, 'LIVE_NOT_ACTIVE', 'Siaran tidak sedang live');
  const provider = s.provider || require('../config').liveProvider;
  if (provider !== 'livekit') throw new ApiError(409, 'GUEST_NOT_SUPPORTED', 'Kursi tamu hanya tersedia di siaran LiveKit (host perlu APK terbaru)');
}

/** Data kursi tamu untuk detail siaran / event realtime. */
async function seatOf(s) {
  if (!s.guest_user_id) return null;
  const u = (await usersBrief([Number(s.guest_user_id)])).get(Number(s.guest_user_id));
  return u ? { ...u, muted: !!s.guest_muted, since: s.guest_since } : null;
}

async function broadcast(id) {
  const s = await streamOf(id);
  const guest = await seatOf(s);
  const payload = { id: Number(id), guest };
  realtime.emitLive(Number(id), 'live:guest', payload);
  realtime.emitTo(Number(s.host_id), 'live:guest', payload);
  return guest;
}

async function pendingCount(id) {
  return (await db.query(`SELECT COUNT(*)::int AS n FROM live_guest_requests WHERE stream_id = $1`, [id])).rows[0].n;
}

// Izin publish di LiveKit: hanya sumber mikrofon. Gagal diam-diam (server LiveKit mati = tamu tidak terdengar saja).
function setMicPermission(s, userId, on) {
  return livekit.updatePermission(s.public_id, String(Number(userId)), on);
}

/** Penonton: minta naik kursi. */
async function request(userId, id) {
  const live = require('./live');
  const s = await streamOf(id);
  assertLiveKit(s);
  if (Number(s.host_id) === userId) throw badRequest('Host tidak bisa naik kursi tamu');
  if (!(await live.watchable(userId, id))) throw forbidden('Kamu tidak bisa menonton siaran ini');
  if (Number(s.guest_user_id) === userId) throw new ApiError(409, 'ALREADY_GUEST', 'Kamu sudah di kursi tamu');
  if ((await pendingCount(id)) >= MAX_PENDING) throw new ApiError(429, 'GUEST_QUEUE_FULL', 'Antrean kursi tamu penuh, coba lagi nanti');
  const ins = await db.query(`INSERT INTO live_guest_requests (stream_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [id, userId]);
  const u = (await usersBrief([userId])).get(userId);
  if (ins.rowCount) realtime.emitTo(Number(s.host_id), 'live:guestreq', { id: Number(id), user: u, pending: await pendingCount(id) });
  return { requested: true };
}

/** Penonton: batalkan permintaan. */
async function cancel(userId, id) {
  const s = await streamOf(id);
  const del = await db.query(`DELETE FROM live_guest_requests WHERE stream_id = $1 AND user_id = $2`, [id, userId]);
  if (del.rowCount) realtime.emitTo(Number(s.host_id), 'live:guestreq', { id: Number(id), cancelled: userId, pending: await pendingCount(id) });
  return { requested: false };
}

async function hostStream(hostId, id) {
  const s = await streamOf(id);
  if (Number(s.host_id) !== hostId) throw forbidden('Bukan siaran kamu');
  return s;
}

/** Host: daftar permintaan (terlama di atas) + kursi saat ini. */
async function requests(hostId, id) {
  const s = await hostStream(hostId, id);
  const { rows } = await db.query(`SELECT user_id, created_at FROM live_guest_requests WHERE stream_id = $1 ORDER BY created_at LIMIT $2`, [id, MAX_PENDING]);
  const users = await usersBrief(rows.map((r) => Number(r.user_id)));
  return { guest: await seatOf(s), items: rows.map((r) => ({ ...users.get(Number(r.user_id)), requestedAt: r.created_at })).filter((x) => x.id) };
}

/** Host: terima permintaan. Kursi harus kosong (turunkan tamu lama dulu). */
async function accept(hostId, id, userId) {
  const s0 = await hostStream(hostId, id);
  assertLiveKit(s0);
  const s = await db.tx(async (c) => {
    const st = (await c.query(`SELECT * FROM live_streams WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (st.guest_user_id && Number(st.guest_user_id) !== userId) throw new ApiError(409, 'GUEST_SEAT_TAKEN', 'Kursi tamu sudah terisi. Turunkan tamu sekarang dulu.');
    const del = await c.query(`DELETE FROM live_guest_requests WHERE stream_id = $1 AND user_id = $2`, [id, userId]);
    if (!del.rowCount && Number(st.guest_user_id) !== userId) throw notFound('Permintaan sudah tidak ada (dibatalkan penonton)');
    return (await c.query(`UPDATE live_streams SET guest_user_id = $2, guest_muted = false, guest_since = COALESCE(guest_since, now()) WHERE id = $1 RETURNING *`, [id, userId])).rows[0];
  });
  // penonton harus masih ada di room
  if (!(await require('./live').watchable(userId, id))) {
    await db.query(`UPDATE live_streams SET guest_user_id = NULL, guest_since = NULL WHERE id = $1 AND guest_user_id = $2`, [id, userId]);
    throw new ApiError(409, 'GUEST_LEFT', 'Penonton sudah tidak ada di room');
  }
  await setMicPermission(s, userId, true);
  const guest = await broadcast(id);
  realtime.emitTo(userId, 'live:guestyou', { id: Number(id), accepted: true });
  realtime.emitTo(hostId, 'live:guestreq', { id: Number(id), pending: await pendingCount(id) });
  return { guest };
}

/** Host: tolak permintaan. */
async function reject(hostId, id, userId) {
  await hostStream(hostId, id);
  const del = await db.query(`DELETE FROM live_guest_requests WHERE stream_id = $1 AND user_id = $2`, [id, userId]);
  if (del.rowCount) realtime.emitTo(userId, 'live:guestyou', { id: Number(id), rejected: true });
  return { pending: await pendingCount(id) };
}

/** Host menurunkan tamu, atau tamu turun sendiri. */
async function leave(actorId, id) {
  const s = await streamOf(id);
  const isHost = Number(s.host_id) === actorId;
  if (!isHost && Number(s.guest_user_id) !== actorId) {
    // bukan tamu: anggap batal minta (tombol yang sama di app)
    return cancel(actorId, id);
  }
  if (!s.guest_user_id) return { guest: null };
  const guestId = Number(s.guest_user_id);
  await db.query(`UPDATE live_streams SET guest_user_id = NULL, guest_muted = false, guest_since = NULL WHERE id = $1 AND guest_user_id = $2`, [id, guestId]);
  if (s.status === 'live') await setMicPermission(s, guestId, false);
  await broadcast(id);
  if (isHost) realtime.emitTo(guestId, 'live:guestyou', { id: Number(id), removed: true });
  return { guest: null };
}

/** Host: bisukan / nyalakan mikrofon tamu (izin publish dicabut saat dibisukan). */
async function mute(hostId, id, muted) {
  const s = await hostStream(hostId, id);
  if (!s.guest_user_id) throw new ApiError(409, 'NO_GUEST', 'Kursi tamu kosong');
  await db.query(`UPDATE live_streams SET guest_muted = $2 WHERE id = $1`, [id, !!muted]);
  await setMicPermission(s, Number(s.guest_user_id), !muted);
  return { guest: await broadcast(id) };
}

/** Penonton keluar room / diblokir: lepaskan kursi & permintaan. Gagal diam-diam. */
async function onViewerGone(id, userId) {
  try {
    const s = await streamOf(id);
    await db.query(`DELETE FROM live_guest_requests WHERE stream_id = $1 AND user_id = $2`, [id, userId]);
    if (Number(s.guest_user_id) === Number(userId)) await leave(Number(userId), id);
  } catch {
    /* abaikan */
  }
}

module.exports = { request, cancel, requests, accept, reject, leave, mute, seatOf, onViewerGone };
