const { Server } = require('socket.io');
const db = require('./db');
const { verifyAccessToken } = require('./lib/tokens');

let io = null;
// Tanda online diperpanjang 1 menit setelah koneksi terakhir putus (mis. app diminimalkan sebentar)
const PRESENCE_GRACE_MS = 60_000;
const lastGone = new Map();
// Penonton live: streamId -> Map(userId -> jumlah socket). Penonton dihitung per pengguna.
const liveViewers = new Map();

// Jumlah penonton bot per siaran (hanya tampilan; lihat services/liveBots.js)
const botCounts = new Map();
function setBots(id, n) {
  if (n > 0) botCounts.set(Number(id), n);
  else botCounts.delete(Number(id));
}
/** Jumlah penonton yang ditampilkan: penonton asli + bot. */
function shownCount(id) {
  return liveCount(id) + (botCounts.get(Number(id)) || 0);
}

function liveCount(id) {
  const m = liveViewers.get(Number(id));
  return m ? m.size : 0;
}

/** Id pengguna yang sedang menonton siaran. */
function liveViewerIds(id) {
  const m = liveViewers.get(Number(id));
  return m ? [...m.keys()] : [];
}

// Penonton yang koneksinya putus (app diminimalkan, sinyal goyang) tetap dihitung sebentar sebelum dikeluarkan
const VIEWER_GRACE_MS = Number(process.env.LIVE_VIEWER_GRACE_MS ?? 45_000);

function dropViewer(id, userId) {
  const m = liveViewers.get(id);
  if (!m) return;
  const n = (m.get(userId) || 1) - 1;
  if (n <= 0) m.delete(userId);
  else m.set(userId, n);
  if (!m.size) liveViewers.delete(id);
  if (io) io.to(`live:${id}`).emit('live:viewers', { id, count: shownCount(id) });
}

function liveLeave(socket, id, { graceful = false } = {}) {
  if (socket.data.preview && socket.data.preview.has(id)) {
    socket.data.preview.delete(id);
    if (!(socket.data.live && socket.data.live.has(id))) socket.leave(`live:${id}`);
  }
  // Host yang memantau room siarannya sendiri: tidak dihitung sebagai penonton
  if (socket.data.hostLive && socket.data.hostLive.has(id)) {
    socket.data.hostLive.delete(id);
    socket.leave(`live:${id}`);
    return;
  }
  if (socket.data.announced) socket.data.announced.delete(id);
  const joined = socket.data.live;
  if (!joined || !joined.has(id)) return;
  joined.delete(id);
  socket.leave(`live:${id}`);
  if (graceful && VIEWER_GRACE_MS > 0) {
    const userId = socket.data.userId;
    setTimeout(() => dropViewer(id, userId), VIEWER_GRACE_MS).unref();
    return;
  }
  dropViewer(id, socket.data.userId);
}

/**
 * Keluarkan semua penonton dari room live (kecuali pengguna `exceptUserId`, yaitu host): socket mereka keluar dari room,
 * hitungan penonton dikosongkan, dan tiap penonton menerima event `live:locked` supaya layarnya beralih ke layar tiket.
 */
async function kickViewers(id, exceptUserId, keep = new Set()) {
  id = Number(id);
  if (!io) return 0;
  const sockets = await io.in(`live:${id}`).fetchSockets();
  let n = 0;
  for (const sk of sockets) {
    if (Number(sk.data.userId) === Number(exceptUserId) || keep.has(Number(sk.data.userId))) continue;
    sk.leave(`live:${id}`);
    if (sk.data.live) sk.data.live.delete(id);
    if (sk.data.preview) sk.data.preview.delete(id);
    if (sk.data.announced) sk.data.announced.delete(id);
    sk.emit('live:locked', { id });
    n++;
  }
  // semua yang bukan host dihapus dari hitungan penonton (termasuk yang sedang dalam masa tenggang sambungan)
  const m = liveViewers.get(id);
  if (m) {
    for (const uid of [...m.keys()]) if (Number(uid) !== Number(exceptUserId) && !keep.has(Number(uid))) m.delete(uid);
    if (!m.size) liveViewers.delete(id);
  }
  io.to(`live:${id}`).emit('live:viewers', { id, count: shownCount(id) });
  return n;
}

/**
 * Keluarkan satu pengguna dari room live (diblokir host): socket-nya keluar room, hitungan penonton diperbarui,
 * dan app pengguna menerima `live:blocked` supaya layar live ditutup.
 */
async function removeViewer(id, userId) {
  id = Number(id);
  userId = Number(userId);
  if (!io) return 0;
  const sockets = await io.in(`user:${userId}`).fetchSockets();
  let n = 0;
  for (const sk of sockets) {
    if (sk.data.live) sk.data.live.delete(id);
    if (sk.data.preview) sk.data.preview.delete(id);
    if (sk.data.announced) sk.data.announced.delete(id);
    sk.leave(`live:${id}`);
    sk.emit('live:blocked', { id });
    n++;
  }
  const m = liveViewers.get(id);
  if (m) {
    m.delete(userId);
    if (!m.size) liveViewers.delete(id);
  }
  io.to(`live:${id}`).emit('live:viewers', { id, count: shownCount(id) });
  return n;
}

function emitLive(id, event, payload) {
  if (io) io.to(`live:${id}`).emit(event, payload);
}

// Kirim ke satu room live kecuali satu pengguna (mis. host menerima versi pesan yang berbeda)
function emitLiveExcept(id, event, payload, exceptUserId) {
  if (io) io.to(`live:${id}`).except(`user:${exceptUserId}`).emit(event, payload);
}

// Kirim ke semua orang yang sedang berada di ruang live mana pun (pengumuman global)
function emitAllLive(event, payload, alsoUserIds = []) {
  if (!io) return;
  // Host yang sedang siaran ikut lewat room pribadinya, supaya tetap menerima walau socketnya belum/sedang tidak ada di room live
  const rooms = [...io.sockets.adapter.rooms.keys()].filter((r) => r.startsWith('live:'));
  for (const uid of alsoUserIds) rooms.push(`user:${uid}`);
  if (rooms.length) io.to(rooms).emit(event, payload);
}

// Siaran berakhir: semua penonton keluar dari room dan hitungannya dibersihkan
function closeLiveRoom(id) {
  botCounts.delete(Number(id));
  if (!io) return;
  io.in(`live:${id}`).socketsLeave(`live:${id}`);
  liveViewers.delete(Number(id));
}

/**
 * Socket.io: setiap koneksi WAJIB membawa access token (handshake.auth.token).
 * User otomatis masuk room `user:<id>`; server mengirim event ke room itu.
 *
 * Event dari server:
 *   message:new      { conversationId, message, conversation }
 *   wallet:update    { coins, diamonds }
 *   wa:unlocked      { conversationId }
 *   chat:refunded    { conversationId, amount, messageIds }
 *   typing           { conversationId, userId }
 * Event dari aplikasi:
 *   typing           { conversationId }
 */
function attach(httpServer) {
  // Ping lebih sering supaya koneksi mati (pindah jaringan, HP tidur) cepat terdeteksi dan menyambung ulang
  io = new Server(httpServer, { cors: { origin: '*' }, pingInterval: 10_000, pingTimeout: 8_000 });

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth && socket.handshake.auth.token;
      const { id, sid } = verifyAccessToken(token);
      const { rows } = await db.query(`SELECT id, status, session_sid FROM users WHERE id = $1`, [id]);
      if (!rows.length || rows[0].status !== 'active') return next(new Error('UNAUTHORIZED'));
      if (rows[0].session_sid && sid !== rows[0].session_sid) return next(new Error('UNAUTHORIZED')); // login di perangkat lain
      socket.data.userId = id;
      next();
    } catch (e) {
      next(new Error('UNAUTHORIZED'));
    }
  });

  io.on('connection', (socket) => {
    const userId = socket.data.userId;
    socket.join(`user:${userId}`);
    db.query(`UPDATE users SET last_seen_at = now() WHERE id = $1`, [userId]).catch(() => {});
    // Detak jantung dari app: koneksi yang macet (sinyal HP buruk, upload video host penuh) cepat ketahuan lalu disambung ulang
    socket.on('rt:ping', (ack) => typeof ack === 'function' && ack(Date.now()));
    socket.emit('rt:hello', { ping: true });

    socket.on('typing', async (data) => {
      const convId = Number(data && data.conversationId);
      if (!Number.isSafeInteger(convId)) return;
      const { rows } = await db
        .query(`SELECT user_id, host_id FROM conversations WHERE id = $1`, [convId])
        .catch(() => ({ rows: [] }));
      const c = rows[0];
      if (!c) return;
      const other = Number(c.user_id) === userId ? Number(c.host_id) : Number(c.host_id) === userId ? Number(c.user_id) : null;
      if (!other) return;
      const blocked = await db
        .query(`SELECT 1 FROM blocks WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1) LIMIT 1`, [userId, other])
        .catch(() => ({ rows: [{}] }));
      if (blocked.rows.length) return;
      io.to(`user:${other}`).emit('typing', { conversationId: convId, userId });
    });

    // Penonton live: gabung / keluar room siaran
    socket.on('live:join', async (data, ack) => {
      const id = Number(data && data.id);
      if (!Number.isSafeInteger(id)) return typeof ack === 'function' && ack({ ok: false });
      const s = await require('./services/live').watchable(userId, id);
      if (!s) {
        // Room tiket belum dibayar: ikut room hanya untuk melihat obrolan & jumlah penonton (tidak dihitung, tidak diumumkan)
        const p = await require('./services/live').previewable(userId, id);
        if (!p) return typeof ack === 'function' && ack({ ok: false });
        socket.data.preview = socket.data.preview || new Set();
        socket.data.preview.add(id);
        socket.join(`live:${id}`);
        return typeof ack === 'function' && ack({ ok: true, count: shownCount(id), preview: true });
      }
      if (socket.data.preview && socket.data.preview.has(id)) socket.data.preview.delete(id); // tiket baru dibeli
      if (Number(s.host_id) === userId) {
        // Host: ikut room untuk menerima obrolan & jumlah penonton, tanpa menambah hitungan penonton
        socket.data.hostLive = socket.data.hostLive || new Set();
        socket.data.hostLive.add(id);
        socket.join(`live:${id}`);
        return typeof ack === 'function' && ack({ ok: true, count: shownCount(id), host: true });
      }
      socket.data.live = socket.data.live || new Set();
      if (!socket.data.live.has(id)) {
        socket.data.live.add(id);
        socket.join(`live:${id}`);
        const m = liveViewers.get(id) || new Map();
        m.set(userId, (m.get(userId) || 0) + 1);
        liveViewers.set(id, m);
        require('./services/live').notePeak(id, m.size);
        io.to(`live:${id}`).emit('live:viewers', { id, count: shownCount(id) });
      }
      // Diumumkan setiap kali pengguna MEMBUKA layar siaran (fresh), termasuk masuk ulang ke room yang sama.
      // Sambung ulang otomatis karena sinyal (tanpa fresh) tidak diumumkan lagi.
      if (data && data.fresh) {
        socket.data.announced = socket.data.announced || new Set();
        if (!socket.data.announced.has(id)) {
          socket.data.announced.add(id);
          require('./services/live').announceJoin(id, userId).catch(() => {});
        }
      }
      if (typeof ack === 'function') ack({ ok: true, count: shownCount(id) });
    });
    socket.on('live:leave', (data) => {
      const id = Number(data && data.id);
      if (Number.isSafeInteger(id)) liveLeave(socket, id);
    });

    socket.on('disconnect', () => {
      for (const id of [...(socket.data.live || [])]) liveLeave(socket, id, { graceful: true });
      if (!isOnline(userId)) lastGone.set(userId, Date.now());
      db.query(`UPDATE users SET last_seen_at = now() WHERE id = $1`, [userId]).catch(() => {});
    });
  });

  return io;
}

function emitTo(userIds, event, payload) {
  if (!io) return;
  for (const id of [].concat(userIds)) io.to(`user:${id}`).emit(event, payload);
}

// Putuskan semua koneksi socket seorang user (mis. akun dihapus)
function disconnectUser(userId) {
  if (!io) return;
  io.in(`user:${userId}`).disconnectSockets(true);
}

function isOnline(userId) {
  if (!io) return false;
  const room = io.sockets.adapter.rooms.get(`user:${userId}`);
  return !!room && room.size > 0;
}

// Status online untuk tampilan: tersambung, atau baru terputus kurang dari 1 menit lalu
function isPresent(userId) {
  if (isOnline(userId)) return true;
  const t = lastGone.get(Number(userId));
  if (!t) return false;
  if (Date.now() - t < PRESENCE_GRACE_MS) return true;
  lastGone.delete(Number(userId));
  return false;
}

// Semua id user yang sedang tersambung (online)
function onlineUserIds() {
  if (!io) return [];
  const ids = [];
  for (const [name, members] of io.sockets.adapter.rooms) {
    if (name.startsWith('user:') && members.size > 0) ids.push(Number(name.slice(5)));
  }
  return ids;
}

// Id user yang tampil online (termasuk masa tenggang 1 menit)
function presentUserIds() {
  const ids = new Set(onlineUserIds());
  for (const id of [...lastGone.keys()]) if (isPresent(id)) ids.add(id);
  return [...ids];
}

module.exports = { liveCount, shownCount, setBots, liveViewerIds, kickViewers, removeViewer, emitLive, emitLiveExcept, emitAllLive, closeLiveRoom, presentUserIds, attach, emitTo, isOnline, isPresent, onlineUserIds, disconnectUser };
