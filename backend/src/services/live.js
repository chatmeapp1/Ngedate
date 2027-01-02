const crypto = require('crypto');
const querystring = require('querystring');
const { RtcTokenBuilder, RtcRole } = require('agora-token');
const db = require('../db');
const livekit = require('./livekit');
const config = require('../config');
const realtime = require('../realtime');
const liveBots = require('./liveBots');
const challenges = require('../routes/challenges');
const safety = require('./safety');
const { getSettings } = require('./settings');
const pk = require('./pk');
const mystery = require('./liveMystery');
const { levelOf, vipOf, weekIncomeSql, assertVipForGift } = require('./membership');
const { containsContact } = require('../lib/contactFilter');
const jackpot = require('./jackpot');
const wallet = require('./wallet');
const notifications = require('./notifications');
const push = require('./push');
const v = require('../lib/validate');
const { ApiError, badRequest, forbidden, notFound, conflict } = require('../lib/errors');

/**
 * Live stream tahap 1.
 *   Host   : POST /api/live/start -> dapat alamat RTMP + kunci siaran; menyiarkan dari aplikasi RTMP (OBS, Larix, dll).
 *   Server : MediaMTX menerima RTMP dan menyajikan LL-HLS. Setiap publish/read dicek ke /api/live-media/auth.
 *   Backend: job sinkron membaca /v3/paths/list MediaMTX; siaran 'waiting' menjadi 'live' begitu publisher siap,
 *            dan berakhir otomatis bila terputus lebih dari DROP_GRACE_MS atau tidak pernah mulai (WAIT_TIMEOUT_MS).
 *   Penonton: memutar HLS lewat /live-hls/..., ikut obrolan live lewat socket (live:join) dan REST (chat).
 */
const DROP_GRACE_MS = 30_000;
const WAIT_TIMEOUT_MS = 15 * 60_000;
const CHAT_MAX = 200;
const CHAT_GAP_MS = 1200;
const CHAT_KEEP = 80;
const PATH_RE = /^live\/([a-f0-9]{16})$/;

const chatBuffers = new Map(); // streamId -> pesan terbaru
const joinBuffers = new Map(); // streamId -> penonton yang baru bergabung (untuk layar yang tersambung ulang)
const lastChatAt = new Map(); // userId -> waktu pesan terakhir
const peaks = new Map(); // streamId -> penonton tertinggi (disimpan saat siaran berakhir)

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const safeEq = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

const AGORA_TOKEN_TTL = 12 * 3600;

/** Data masuk channel Agora. Token dibuat di server (kunci App Certificate tidak pernah ke app). */
function agoraInfo(row, userId, publisher) {
  const uid = Number(userId);
  let token = null;
  if (config.agoraAppCertificate) {
    token = RtcTokenBuilder.buildTokenWithUid(
      config.agoraAppId,
      config.agoraAppCertificate,
      row.public_id,
      uid,
      publisher ? RtcRole.PUBLISHER : RtcRole.SUBSCRIBER,
      AGORA_TOKEN_TTL,
      AGORA_TOKEN_TTL
    );
  }
  return { appId: config.agoraAppId, channel: row.public_id, uid, token };
}

/**
 * Penyedia untuk siaran baru host ini.
 * clientLk = app host memang bisa LiveKit (APK baru / PWA). APK lama tetap Agora supaya tidak jatuh ke layar RTMP.
 * auto = pengaturan livekit_auto: 1 = SEMUA host dengan app yang mendukung LiveKit memakai LiveKit;
 * 0 = hanya host uji (LIVEKIT_TEST_HOSTS). Tanpa API key LiveKit di server, selalu LIVE_PROVIDER.
 */
function providerForHost(hostId, clientLk = true, auto = false) {
  if (config.liveProvider !== 'livekit' && clientLk && config.livekitApiKey && config.livekitUrl && (auto || config.livekitTestHosts.includes(Number(hostId)))) return 'livekit';
  return config.liveProvider;
}
const lkAuto = (st) => Number(st && st.livekit_auto) >= 1;
/** Penyedia siaran yang sudah ada (tersimpan saat mulai; siaran lama mengikuti LIVE_PROVIDER). */
const providerOf = (row) => (row && row.provider) || config.liveProvider;

/** Provider RTC (video langsung dari app, tanpa RTMP/HLS): agora atau livekit. */
const isRtc = (p = config.liveProvider) => p === 'agora' || p === 'livekit';

/** Data menonton/menyiarkan sesuai penyedia siaran: { agora, livekit } (yang tidak dipakai = null). */
function rtcInfo(row, userId, publisher) {
  const p = providerOf(row);
  return {
    agora: p === 'agora' ? agoraInfo(row, userId, publisher) : null,
    livekit: p === 'livekit' ? livekit.joinInfo(row.public_id, userId, publisher) : null,
  };
}

function ingestInfo(row, secret, hostId) {
  const provider = providerOf(row);
  if (provider === 'livekit') {
    return { id: Number(row.id), status: row.status, title: row.title, publicId: row.public_id, provider: 'livekit', rtmpUrl: null, streamKey: null, agora: null, livekit: livekit.joinInfo(row.public_id, hostId, true) };
  }
  if (provider === 'agora') {
    return { id: Number(row.id), status: row.status, title: row.title, publicId: row.public_id, provider: 'agora', rtmpUrl: null, streamKey: null, agora: agoraInfo(row, hostId, true) };
  }
  return {
    provider: 'mediamtx',
    id: Number(row.id),
    status: row.status,
    title: row.title,
    publicId: row.public_id,
    rtmpUrl: config.liveRtmpPublic,
    streamKey: `${row.public_id}?user=live&pass=${secret}`,
  };
}

/** Host membuat siaran baru (atau memutar ulang kunci siaran yang masih menunggu). */
/** Batas durasi sekali siaran, dalam detik (0 = tanpa batas). Host tetap bisa langsung mulai siaran baru setelah terputus. */
async function maxSeconds() {
  const st = await getSettings(db);
  return Math.max(0, Math.round(Number(st.live_max_minutes) || 0)) * 60;
}

const elapsedOf = (s) => (s.started_at ? Math.max(0, Math.round((Date.now() - new Date(s.started_at).getTime()) / 1000)) : 0);

/** Putuskan siaran yang durasinya sudah mencapai batas. Dipanggil berkala oleh job. */
async function enforceLimits() {
  const limit = await maxSeconds();
  if (!limit) return 0;
  const { rows } = await db.query(`SELECT id, started_at FROM live_streams WHERE status = 'live' AND started_at IS NOT NULL`);
  let ended = 0;
  for (const r of rows) {
    if (elapsedOf(r) >= limit && (await end(Number(r.id), 'limit'))) ended++;
  }
  return ended;
}

async function start(hostId, titleRaw, clientLk = true) {
  const title = String(titleRaw || '').trim().slice(0, 60);
  if (title && containsContact(title)) {
    throw new ApiError(422, 'CONTACT_BLOCKED', 'Judul tidak boleh berisi nomor HP, link, atau akun sosial media');
  }
  return db.tx(async (client) => {
    const { rows: u } = await client.query(`SELECT role, status, host_status, verified, gender FROM users WHERE id = $1 FOR UPDATE`, [hostId]);
    if (!u.length || u[0].role !== 'host') throw forbidden('Hanya host yang bisa live');
    if (u[0].status !== 'active' || u[0].host_status !== 'approved') throw forbidden('Akun host belum aktif');
    // Host cowok tidak perlu verifikasi wajah (cukup disetujui admin)
    if (!u[0].verified && u[0].gender !== 'male') throw new ApiError(403, 'NOT_VERIFIED', 'Selesaikan verifikasi wajah dulu sebelum live');
    const { rows: bn } = await client.query(`SELECT live_banned_until FROM users WHERE id = $1 AND live_banned_until > now()`, [hostId]);
    if (bn.length) {
      const until = new Date(bn[0].live_banned_until).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' });
      throw new ApiError(403, 'LIVE_BANNED', `Kamu dilarang siaran sampai ${until} WIB karena pelanggaran. Hubungi admin bila ada pertanyaan.`);
    }

    const { rows: cur } = await client.query(`SELECT * FROM live_streams WHERE host_id = $1 AND status <> 'ended' FOR UPDATE`, [hostId]);
    const provider = providerForHost(hostId, clientLk, lkAuto(await getSettings(client)));
    const secret = crypto.randomBytes(12).toString('hex');
    if (cur.length) {
      if (cur[0].status === 'live') throw conflict('Siaran kamu sedang berlangsung', 'LIVE_ACTIVE');
      const { rows } = await client.query(
        `UPDATE live_streams SET title = $2, secret_hash = $3, created_at = now(), provider = $4 WHERE id = $1 RETURNING *`,
        [cur[0].id, title, sha(secret), provider]
      );
      return ingestInfo(rows[0], secret, hostId);
    }
    const publicId = crypto.randomBytes(8).toString('hex');
    const { rows } = await client.query(
      `INSERT INTO live_streams (host_id, title, public_id, secret_hash, provider) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [hostId, title, publicId, sha(secret), provider]
    );
    return ingestInfo(rows[0], secret, hostId);
  });
}

/** Dipanggil MediaMTX (authMethod http). Mengembalikan true bila diizinkan. */
async function authorize({ action, path, query, password }) {
  const m = PATH_RE.exec(String(path || ''));
  if (!m) return false;
  const { rows } = await db.query(
    `SELECT s.status, s.secret_hash, u.status AS host_status FROM live_streams s JOIN users u ON u.id = s.host_id WHERE s.public_id = $1`,
    [m[1]]
  );
  const s = rows[0];
  if (!s || s.status === 'ended' || s.host_status !== 'active') return false;
  if (action === 'publish') {
    const pass = querystring.parse(String(query || '')).pass || password || '';
    return !!pass && safeEq(sha(pass), s.secret_hash);
  }
  if (action === 'read' || action === 'playback') return true;
  return false;
}

async function kickPublisher(publicId) {
  if (!config.liveMediaApi) return;
  try {
    const r = await fetch(`${config.liveMediaApi}/v3/paths/get/live/${publicId}`, { signal: AbortSignal.timeout(2000) });
    if (!r.ok) return;
    const p = await r.json();
    if (p.source && p.source.type === 'rtmpConn' && p.source.id) {
      await fetch(`${config.liveMediaApi}/v3/rtmpconns/kick/${p.source.id}`, { method: 'POST', signal: AbortSignal.timeout(2000) });
    }
  } catch (e) {
    /* media server tidak terjangkau: siaran tetap ditandai berakhir */
  }
}

/** Agora: keluarkan host dari channel lewat REST (butuh AGORA_CUSTOMER_ID/SECRET). Gagal diam-diam; siaran tetap ditandai berakhir. */
async function kickAgora(publicId, hostId, minutes) {
  if (!config.agoraCustomerId || !config.agoraCustomerSecret || !config.agoraAppId) return;
  try {
    const r = await fetch('https://api.agora.io/dev/v1/kicking-rule', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Basic ' + Buffer.from(`${config.agoraCustomerId}:${config.agoraCustomerSecret}`).toString('base64'),
      },
      body: JSON.stringify({ appid: config.agoraAppId, cname: publicId, uid: Number(hostId), time: Math.min(1440, Math.max(1, Math.round(minutes || 5))), privileges: ['join_channel'] }),
      signal: AbortSignal.timeout(5000),
    });
    // Catat hasilnya supaya terlihat di log server (isi balasan tidak memuat kunci)
    const text = (await r.text().catch(() => '')).slice(0, 200);
    if (r.ok) console.log(`[agora] host ${hostId} dikeluarkan dari channel (HTTP ${r.status})`);
    else console.warn(`[agora] gagal mengeluarkan host ${hostId}: HTTP ${r.status} ${text}`);
  } catch (e) {
    console.warn(`[agora] gagal mengeluarkan host ${hostId}: ${e.message}`);
  }
}

/** Mengakhiri siaran. reason: host | admin | dropped | timeout | limit | absent. note: catatan admin untuk host (opsional). */
async function end(id, reason, note = null, banMinutes = 0) {
  const peak = Math.max(peaks.get(Number(id)) || 0, realtime.liveCount(id));
  const { rows } = await db.query(
    `UPDATE live_streams SET status = 'ended', ended_at = now(), ended_reason = $2, peak_viewers = GREATEST(peak_viewers, $3), ended_note = $4
     WHERE id = $1 AND status <> 'ended' RETURNING *`,
    [id, reason, peak, note]
  );
  if (!rows.length) return null;
  const s = rows[0];
  realtime.emitLive(Number(s.id), 'live:ended', { id: Number(s.id), reason });
  realtime.emitTo(Number(s.host_id), 'live:ended', { id: Number(s.id), reason, note: note || null });
  realtime.closeLiveRoom(Number(s.id));
  chatBuffers.delete(Number(s.id));
  joinBuffers.delete(Number(s.id));
  peaks.delete(Number(s.id));
  pk.onStreamEnd(Number(s.id)).catch((e) => console.error('[pk]', e.message));
  jackpot.closeRoom(Number(s.id)).catch((e) => console.error('[jackpot]', e.message));
  const provider = providerOf(s);
  if (provider === 'mediamtx') kickPublisher(s.public_id);
  if (provider === 'agora' && reason === 'admin') kickAgora(s.public_id, s.host_id, banMinutes || 5);
  if (provider === 'livekit') livekit.closeRoom(s.public_id);
  return s;
}

async function endByHost(hostId, id, reason = 'host') {
  const { rows } = await db.query(`SELECT host_id FROM live_streams WHERE id = $1`, [id]);
  if (!rows.length || Number(rows[0].host_id) !== hostId) throw notFound('Siaran tidak ditemukan');
  await end(id, reason);
  return { ok: true };
}

// Kemenangan Lucky Gift beruntun per (siaran, pengguna, gift): { total, best, steps, at }
const winRuns = new Map();
const WIN_RUN_GAP_MS = 20_000;

/** Tambahkan kemenangan ke total beruntun. Mengembalikan { total, best } bila baris obrolan harus ditampilkan, selain itu null. min = 0: tampilkan tiap kemenangan. */
function bumpWinRun(liveId, userId, giftId, jackpot, min) {
  const now = Date.now();
  if (winRuns.size > 2000) for (const [k, v] of winRuns) if (now - v.at > WIN_RUN_GAP_MS) winRuns.delete(k);
  if (!(min > 0)) return { total: jackpot.winCoins, best: jackpot.bestMult };
  const key = `${liveId}:${userId}:${giftId}`;
  let run = winRuns.get(key);
  if (!run || now - run.at > WIN_RUN_GAP_MS) run = { total: 0, best: 0, steps: 0, at: now };
  run.total += jackpot.winCoins;
  run.best = Math.max(run.best, jackpot.bestMult);
  run.at = now;
  winRuns.set(key, run);
  const steps = Math.floor(run.total / min);
  if (steps <= run.steps) return null;
  run.steps = steps;
  return { total: run.total, best: run.best };
}

/**
 * Beri tahu pengikut host bahwa ia mulai live (notifikasi dalam app + push). Sekali per siaran,
 * dengan jeda per host dan batas jumlah penerima; pengikut yang memblokir atau diblokir host dilewati.
 */
async function notifyFollowers(s) {
  const st = await getSettings(db);
  const max = Math.max(0, Math.round(Number(st.live_notify_max) || 0));
  if (!max) return 0;
  const cooldown = Math.max(0, Math.round(Number(st.live_notify_cooldown_min) || 0));
  const hostId = Number(s.host_id);
  // sekali per siaran
  const claim = await db.query(`UPDATE live_streams SET followers_notified_at = now() WHERE id = $1 AND followers_notified_at IS NULL RETURNING id`, [s.id]);
  if (!claim.rowCount) return 0;
  // jeda per host
  const cd = await db.query(
    `UPDATE users SET last_live_notify_at = now()
     WHERE id = $1 AND (last_live_notify_at IS NULL OR last_live_notify_at < now() - ($2 || ' minutes')::interval) RETURNING display_name`,
    [hostId, String(cooldown)]
  );
  if (!cd.rowCount) return 0;
  const hostName = cd.rows[0].display_name;
  const { rows } = await db.query(
    `SELECT u.id FROM follows f JOIN users u ON u.id = f.follower_id
     WHERE f.followee_id = $2 AND u.status = 'active' AND ${safety.notBlockedSql('u', 2)}
     ORDER BY f.created_at DESC LIMIT $1`,
    [max, hostId]
  );
  const title = `${hostName} sedang live`;
  const body = s.title ? `${s.title} — ketuk untuk menonton` : 'Ketuk untuk menonton sekarang';
  const data = { liveId: Number(s.id), hostId };
  for (let i = 0; i < rows.length; i += 20) {
    await Promise.all(
      rows.slice(i, i + 20).map(async (r) => {
        await notifications.notify(Number(r.id), 'live', title, body, data);
        push.notifyLater(Number(r.id), { title, body, data: { type: 'live', liveId: Number(s.id), hostId } });
      })
    );
  }
  return rows.length;
}

/**
 * Menyelaraskan status dengan daftar path MediaMTX (items dari GET /v3/paths/list).
 * waiting -> live saat publisher siap; live yang terputus > DROP_GRACE_MS berakhir; waiting terlalu lama berakhir.
 */
async function syncFromPaths(items) {
  const ready = new Set((items || []).filter((i) => i && i.ready).map((i) => i.name));
  const { rows } = await db.query(`SELECT * FROM live_streams WHERE status <> 'ended'`);
  const now = Date.now();
  for (const s of rows) {
    const isReady = ready.has(`live/${s.public_id}`);
    if (isReady) {
      if (s.status !== 'live') {
        await db.query(`UPDATE live_streams SET status = 'live', started_at = COALESCE(started_at, now()), disconnected_at = NULL WHERE id = $1`, [s.id]);
        realtime.emitTo(Number(s.host_id), 'live:started', { id: Number(s.id) });
        notifyFollowers(s).catch((e) => console.warn('[live] notifikasi pengikut gagal:', e.message));
      } else if (s.disconnected_at) {
        await db.query(`UPDATE live_streams SET disconnected_at = NULL WHERE id = $1`, [s.id]);
      }
    } else if (s.status === 'live') {
      if (!s.disconnected_at) {
        await db.query(`UPDATE live_streams SET disconnected_at = now() WHERE id = $1`, [s.id]);
      } else if (now - new Date(s.disconnected_at).getTime() > DROP_GRACE_MS) {
        await end(s.id, 'dropped');
      }
    } else if (now - new Date(s.created_at).getTime() > WAIT_TIMEOUT_MS) {
      await end(s.id, 'timeout');
    }
  }
}

/** Agora/LiveKit: siaran dianggap tersambung bila app host mengirim detak dalam 15 detik terakhir. */
async function beatItems(onlyLivekit = false) {
  const { rows } = await db.query(
    `SELECT public_id FROM live_streams WHERE status <> 'ended' AND last_beat_at > now() - interval '15 seconds'${onlyLivekit ? ` AND provider = 'livekit'` : ''}`
  );
  return rows.map((r) => ({ name: `live/${r.public_id}`, ready: true }));
}
async function syncAgora() {
  await syncFromPaths(await beatItems());
}

/** Detak dari app host yang sedang siaran (tiap beberapa detik). */
async function heartbeat(hostId, id) {
  const { rows } = await db.query(
    `UPDATE live_streams SET last_beat_at = now() WHERE id = $1 AND host_id = $2 AND status <> 'ended' RETURNING status`,
    [id, hostId]
  );
  if (!rows.length) throw notFound('Siaran tidak ditemukan atau sudah berakhir');
  return { ok: true, status: rows[0].status };
}

let warned = false;
async function syncOnce() {
  if (isRtc()) return syncAgora();
  if (!config.liveMediaApi) return;
  let items;
  try {
    const r = await fetch(`${config.liveMediaApi}/v3/paths/list?itemsPerPage=1000`, { signal: AbortSignal.timeout(2500) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    items = (await r.json()).items || [];
    warned = false;
  } catch (e) {
    if (!warned) console.warn('[live] media server tidak terjangkau:', e.message);
    warned = true;
    return; // jangan mengakhiri siaran hanya karena API media server tidak terjangkau
  }
  // Host uji LiveKit di server RTMP: status dari detak, bukan dari media server
  await syncFromPaths(items.concat(await beatItems(true)));
}

const hostBrief = (r) => ({
  checkinFrame: r.checkin_frame_until && new Date(r.checkin_frame_until) > new Date() ? Number(r.checkin_frame) : 0,
  id: Number(r.host_id),
  displayName: r.display_name,
  avatarUrl: r.avatar_url,
  verified: !!r.verified,
  countryCode: r.country_code || null,
});

/**
 * Host mana yang sedang siaran live: Map hostId -> { id, title }. Dipakai kartu host untuk lencana LIVE dan judul siaran.
 * Siaran Host Misteri yang belum terbuka tidak ikut (identitas host tidak boleh tertaut ke siarannya), kecuali includeMystery.
 */
async function liveInfoMap(hostIds, { includeMystery = false } = {}) {
  const ids = [...new Set((hostIds || []).map(Number).filter(Number.isFinite))];
  if (!ids.length) return new Map();
  const { rows } = await db.query(
    `SELECT s.host_id, s.id, s.title, g.price AS ticket_price FROM live_streams s LEFT JOIN gifts g ON g.id = s.ticket_gift_id WHERE s.status = 'live' AND s.host_id = ANY($1::bigint[])${includeMystery ? '' : ` AND NOT (s.mystery_started_at IS NOT NULL AND s.mystery_revealed_at IS NULL)`}`,
    [ids]
  );
  return new Map(rows.map((r) => [Number(r.host_id), { id: Number(r.id), title: r.title || null, ticketPrice: r.ticket_price ? Number(r.ticket_price) : null }]));
}

/** Seperti liveInfoMap, hanya id siaran. */
async function liveIdMap(hostIds) {
  const m = await liveInfoMap(hostIds);
  return new Map([...m].map(([k, v]) => [k, v.id]));
}

async function listLive(viewerId) {
  const { rows } = await db.query(
    `SELECT s.id, s.title, s.started_at, s.host_id, s.status, s.mystery_target, s.mystery_started_at, s.mystery_revealed_at, u.display_name, u.avatar_url, u.verified, u.country_code, g.price AS ticket_price, g.name AS ticket_name
     FROM live_streams s JOIN users u ON u.id = s.host_id LEFT JOIN gifts g ON g.id = s.ticket_gift_id
     WHERE s.status = 'live' AND u.status = 'active' AND ${safety.notBlockedSql('u', 1)}
     ORDER BY s.started_at DESC LIMIT 50`,
    [viewerId]
  );
  const st = await getSettings(db);
  return rows.map((r) => ({ id: Number(r.id), title: r.title, startedAt: r.started_at, viewers: realtime.liveCount(Number(r.id)) + liveBots.countFor(r, st), host: mystery.active(r) && Number(r.host_id) !== Number(viewerId) ? mystery.maskHost(hostBrief(r)) : hostBrief(r), mystery: mystery.active(r), ticket: r.ticket_price ? { name: r.ticket_name, price: Number(r.ticket_price) } : null }));
}

/** Info tiket room (gift yang harus dikirim) atau null bila room tidak dikunci. */
async function ticketInfoOf(giftId) {
  if (!giftId) return null;
  const { rows } = await db.query(`SELECT id, name, icon, image_url, price FROM gifts WHERE id = $1`, [giftId]);
  if (!rows.length) return null;
  const g = rows[0];
  return { giftId: Number(g.id), name: g.name, icon: g.icon, imageUrl: g.image_url, price: Number(g.price) };
}

/** Pesan obrolan versi penonton: tanpa angka penghasilan host */
function viewerChat(m) {
  return m.giftInfo ? { ...m, giftInfo: { ...m.giftInfo, hostIncome: undefined } } : m.boxInfo ? { ...m, boxInfo: { ...m.boxInfo, hostIncome: undefined } } : m;
}

/** Room tiket yang belum dibayar: boleh pratinjau (lihat obrolan & penonton) bila siaran masih berjalan. */
async function previewable(userId, id) {
  try {
    const s = await load(id, userId);
    if (s.status === 'ended') return null;
    return s;
  } catch (e) {
    return null;
  }
}

/** Boleh masuk: host, room tidak dikunci, atau sudah punya tiket untuk siaran ini. */
async function hasAccess(s, userId) {
  if (!s.ticket_gift_id || Number(s.host_id) === Number(userId)) return true;
  const { rows } = await db.query(`SELECT 1 FROM live_tickets WHERE stream_id = $1 AND user_id = $2`, [s.id, userId]);
  return rows.length > 0;
}

async function load(id, viewerId) {
  const { rows } = await db.query(
    `SELECT s.*, u.display_name, u.avatar_url, u.verified, u.country_code, u.status AS host_account, u.checkin_frame, u.checkin_frame_until
     FROM live_streams s JOIN users u ON u.id = s.host_id WHERE s.id = $1`,
    [id]
  );
  if (!rows.length) throw notFound('Siaran tidak ditemukan');
  const s = rows[0];
  if (Number(s.host_id) !== viewerId && (await safety.blockerBetween(db, viewerId, Number(s.host_id)))) throw notFound('Siaran tidak ditemukan');
  return s;
}

/** Data host untuk penonton: disamarkan selama Host Misteri berjalan (host sendiri tetap melihat aslinya). */
const mask = (s, viewerId) => (mystery.active(s) && Number(s.host_id) !== Number(viewerId) ? mystery.maskHost(hostBrief(s)) : hostBrief(s));

async function detail(id, viewerId) {
  const s = await load(id, viewerId);
  const live = s.status !== 'ended';
  const ticket = await ticketInfoOf(s.ticket_gift_id);
  // Room tiket: yang belum bayar hanya melihat info tiket (tanpa token video, obrolan, atau penonton)
  // Room tiket, belum bayar: pratinjau saja. Video dikirim (aplikasi menampilkannya buram & tanpa suara), obrolan dan
  // penonton terlihat, tetapi tidak bisa mengirim obrolan / gift lain sampai tiket dibeli.
  if (ticket && !(await hasAccess(s, viewerId))) {
    const preview = s.status === 'live' && isRtc(providerOf(s));
    return {
      provider: providerOf(s),
      ...(preview ? rtcInfo(s, viewerId, false) : { agora: null, livekit: null }),
      id: Number(s.id),
      title: s.title,
      note: s.note && (!s.note_until || new Date(s.note_until) > new Date()) ? { text: s.note, until: s.note_until } : null,
      status: s.status,
      startedAt: s.started_at,
      endedReason: s.ended_reason,
      viewers: s.status === 'live' ? realtime.shownCount(Number(s.id)) : 0,
      playbackUrl: null,
      host: mask(s, viewerId),
      mystery: await mystery.info(s),
      joins: [],
      chat: s.status === 'live' ? (chatBuffers.get(Number(s.id)) || []).map(viewerChat) : [],
      locked: true,
      ticket,
    };
  }
  const rtc = isRtc(providerOf(s)) && s.status === 'live' && Number(s.host_id) !== viewerId ? rtcInfo(s, viewerId, false) : { agora: null, livekit: null };
  // tamu kursi suara (tidak dibisukan): token boleh mengirim suara mikrofon, supaya tetap terdengar setelah tersambung ulang
  if (rtc.livekit && Number(s.guest_user_id) === viewerId && !s.guest_muted) rtc.livekit = livekit.joinInfo(s.public_id, viewerId, false, { mic: true });
  const live_ = s.status === 'live';
  if (live) realtime.setBots(Number(s.id), liveBots.countFor(s, await getSettings(db)));
  return {
    provider: providerOf(s),
    locked: false,
    ticket,
    agora: rtc.agora,
    livekit: rtc.livekit,
    id: Number(s.id),
    title: s.title,
    // pengumuman host yang masih berlaku
    note: s.note && (!s.note_until || new Date(s.note_until) > new Date()) ? { text: s.note, until: s.note_until } : null,
    status: s.status,
    startedAt: s.started_at,
    endedReason: s.ended_reason,
    viewers: realtime.shownCount(Number(s.id)),
    challenges: live ? await challenges.listFor(s.host_id) : [],
    playbackUrl: live && !isRtc(providerOf(s)) ? `/live-hls/live/${s.public_id}/index.m3u8` : null,
    host: mask(s, viewerId),
    // Host Misteri: progres buka wajah (null = tidak ada misteri di siaran ini)
    mystery: await mystery.info(s),
    // Penonton tidak perlu tahu berapa diamond yang diterima host dari tiap gift
    // penonton yang baru bergabung (60 detik terakhir): layar yang baru tersambung ulang menampilkannya
    joins: (joinBuffers.get(Number(s.id)) || []).filter((j) => Date.now() - new Date(j.at).getTime() < 60_000),
    pk: live_ ? await pk.forStream(Number(s.id), viewerId) : null,
    // Buka WA: target koin host untuk siaran ini (null = mati). Nomor diambil lewat GET /:id/wa
    waTarget: live && s.wa_target ? Number(s.wa_target) : null,
    guest: live_ ? await require('./liveGuest').seatOf(s) : null,
    chat: (chatBuffers.get(Number(s.id)) || []).map((m) => (Number(s.host_id) === viewerId ? m : viewerChat(m))),
  };
}

/** Dipakai socket (live:join): siaran yang boleh ditonton oleh pengguna ini, atau null. */
/** Angka ringkas di atas room: total diamond gift siaran ini dan peringkat host jam ini (berdasarkan diamond yang diterima sejak awal jam). */
async function stats(userId, id) {
  const s = (await watchable(userId, id)) || (await previewable(userId, id));
  if (!s) throw notFound('Siaran tidak ditemukan');
  const { rows } = await db.query(
    `WITH h AS (
       SELECT st.host_id, SUM(l.host_diamonds)::bigint AS d
       FROM live_gift_log l JOIN live_streams st ON st.id = l.stream_id
       WHERE l.created_at >= date_trunc('hour', now())
       GROUP BY st.host_id
     )
     SELECT d, (SELECT COUNT(*)::int + 1 FROM h x WHERE x.d > h.d) AS rank FROM h WHERE host_id = $1`,
    [s.host_id]
  );
  return { giftDiamonds: Number(s.gift_diamonds), hourDiamonds: rows[0] ? Number(rows[0].d) : 0, hourRank: rows[0] ? Number(rows[0].rank) : null };
}

async function watchable(userId, id) {
  try {
    const s = await load(id, userId);
    if (s.status === 'ended') return null;
    if (!(await hasAccess(s, userId))) return null; // room tiket: belum bayar
    realtime.setBots(Number(s.id), liveBots.countFor(s, await getSettings(db)));
    return s;
  } catch (e) {
    return null;
  }
}

function notePeak(id, count) {
  if (count > (peaks.get(id) || 0)) peaks.set(id, count);
}

/** Host mengganti judul saat siaran berjalan; penonton langsung melihat judul baru. */
async function setTitle(hostId, id, titleRaw) {
  const title = String(titleRaw || '').trim().slice(0, 60);
  if (title && containsContact(title)) {
    throw new ApiError(422, 'CONTACT_BLOCKED', 'Judul tidak boleh berisi nomor HP, link, atau akun sosial media');
  }
  const { rows } = await db.query(
    `UPDATE live_streams SET title = $3 WHERE id = $1 AND host_id = $2 AND status <> 'ended' RETURNING id`,
    [id, hostId, title]
  );
  if (!rows.length) throw notFound('Siaran tidak ditemukan');
  realtime.emitLive(id, 'live:title', { id, title });
  return { id, title };
}

/**
 * Host mengunci room dengan satu gift sebagai tiket (giftId), atau membuka kunci (giftId kosong). Gift harus biasa (bukan Lucky, tanpa pengali x2,
 * tanpa syarat VIP) dengan harga dalam batas ticket_min_price..ticket_max_price. Penonton yang sudah ada di room saat dikunci tetap boleh menonton.
 */
async function setTicket(hostId, id, giftIdRaw) {
  const { rows: sr } = await db.query(`SELECT id, status FROM live_streams WHERE id = $1 AND host_id = $2 AND status <> 'ended'`, [id, hostId]);
  if (!sr.length) throw notFound('Siaran tidak ditemukan');
  let giftId = null;
  if (giftIdRaw !== null && giftIdRaw !== undefined && giftIdRaw !== '') {
    giftId = v.id(giftIdRaw, 'giftId');
    const st = await getSettings(db);
    const { rows } = await db.query(`SELECT * FROM gifts WHERE id = $1 AND active`, [giftId]);
    if (!rows.length) throw notFound('Gift tidak ditemukan');
    const g = rows[0];
    if (g.jackpot) throw badRequest('Gift Lucky tidak bisa dijadikan tiket');
    if (Number(g.host_multiplier) > 1) throw badRequest('Gift bertanda x2 tidak bisa dijadikan tiket');
    if (Number(g.vip_min) > 0) throw badRequest('Gift khusus VIP tidak bisa dijadikan tiket');
    if (Number(g.price) < Number(st.ticket_min_price) || Number(g.price) > Number(st.ticket_max_price)) {
      throw badRequest(`Harga tiket harus antara ${Number(st.ticket_min_price)} dan ${Number(st.ticket_max_price)} koin`);
    }
  }
  await db.tx(async (client) => {
    await client.query(`UPDATE live_streams SET ticket_gift_id = $2 WHERE id = $1`, [id, giftId]);
  });
  // Room terkunci: bot dihapus; dibuka lagi: bot kembali
  realtime.setBots(id, giftId ? 0 : liveBots.countFor({}, await getSettings(db)));
  // Saat dikunci, semua penonton yang sedang di dalam dikeluarkan; mereka harus membeli tiket untuk masuk lagi.
  // (Penonton yang sebelumnya sudah membeli tiket untuk siaran ini tetap boleh masuk.)
  if (giftId) {
    const { rows: held } = await db.query(`SELECT user_id FROM live_tickets WHERE stream_id = $1`, [id]);
    const kept = new Set(held.map((r) => Number(r.user_id)));
    await realtime.kickViewers(id, hostId, kept);
  }
  return { id, ticket: await ticketInfoOf(giftId) };
}

/** Pengumuman singkat host (maks 40 karakter) yang tampil sebagai pil di layar semua orang di room. Teks kosong = hapus. Hilang otomatis setelah live_note_minutes. */
async function setNote(hostId, id, textRaw) {
  const text = String(textRaw || '').trim().slice(0, 40);
  if (text && containsContact(text)) {
    throw new ApiError(422, 'CONTACT_BLOCKED', 'Pengumuman tidak boleh berisi nomor HP, link, atau akun sosial media');
  }
  const minutes = Math.max(0, Math.round(Number((await getSettings(db)).live_note_minutes) || 0));
  const { rows } = await db.query(
    `UPDATE live_streams SET note = $3::text, note_until = CASE WHEN $3::text IS NULL OR $4::int = 0 THEN NULL ELSE now() + make_interval(mins => $4::int) END
     WHERE id = $1 AND host_id = $2 AND status <> 'ended' RETURNING note_until`,
    [id, hostId, text || null, minutes]
  );
  if (!rows.length) throw notFound('Siaran tidak ditemukan');
  const note = text ? { text, until: rows[0].note_until } : null;
  realtime.emitLive(id, 'live:note', { id, note });
  return { id, note };
}

/**
 * Daftar penonton yang sedang masuk (maks 50), diurutkan dari kontribusi gift terbesar di siaran ini.
 * Tiap penonton membawa level, VIP, bingkai avatar, dan kontribusi. Host melihat DIAMOND yang ia terima (nilai asli, setelah bagian 10%),
 * penonton lain melihat nilai koin yang dikirim.
 */
async function viewerList(userId, id) {
  const s = (await watchable(userId, id)) || (await previewable(userId, id));
  if (!s) throw notFound('Siaran tidak ditemukan');
  const isHost = Number(s.host_id) === userId;
  const ids = realtime.liveViewerIds(id).slice(-50);
  const settings = await getSettings(db);
  const nBots = liveBots.countFor(s, settings);
  const botViewers = liveBots.botsFor(Number(s.id), nBots).map((b, i) => ({
    id: b.id, displayName: b.displayName, avatarUrl: b.avatarUrl, level: b.level, vip: 0, checkinFrame: 0, frameChoice: null, contribution: 0, bot: true, _order: -1 - i,
  }));
  if (!ids.length) return { count: botViewers.length, unit: isHost ? 'diamond' : 'coin', viewers: botViewers.map(({ _order, ...v }) => v) };
  const [{ rows }, { rows: gl }] = await Promise.all([
    db.query(
      `SELECT id, display_name, avatar_url, topup_total, checkin_frame, (checkin_frame_until > now()) AS frame_active, frame_choice
       FROM users WHERE id = ANY($1::bigint[])`,
      [ids]
    ),
    db.query(`SELECT user_id, SUM(coins)::bigint AS coins, SUM(host_diamonds)::bigint AS diamonds FROM live_gift_log WHERE stream_id = $1 AND user_id = ANY($2::bigint[]) GROUP BY user_id`, [id, ids]),
  ]);
  const by = new Map(rows.map((r) => [Number(r.id), r]));
  const gift = new Map(gl.map((r) => [Number(r.user_id), r]));
  const viewers = ids
    .map((i, order) => {
      const r = by.get(i);
      if (!r) return null;
      const g = gift.get(i);
      const total = Number(r.topup_total || 0);
      return {
        id: Number(r.id),
        displayName: r.display_name,
        avatarUrl: r.avatar_url,
        level: levelOf(total, settings.level_thresholds),
        vip: vipOf(total, settings.vip_thresholds),
        checkinFrame: r.frame_active ? Number(r.checkin_frame) : 0,
        frameChoice: r.frame_choice || null,
        contribution: g ? Number(isHost ? g.diamonds : g.coins) : 0,
        _order: order,
      };
    })
    .filter(Boolean)
    .concat(botViewers)
    .sort((a, b) => b.contribution - a.contribution || b._order - a._order)
    .slice(0, 50)
    .map(({ _order, ...v }) => v);
  return { count: realtime.liveCount(id) + nBots, unit: isHost ? 'diamond' : 'coin', viewers };
}

async function hostCurrent(hostId) {
  const { rows } = await db.query(`SELECT * FROM live_streams WHERE host_id = $1 AND status <> 'ended'`, [hostId]);
  if (!rows.length) return null;
  const s = rows[0];
  if (s.status === 'live') realtime.setBots(Number(s.id), liveBots.countFor(s, await getSettings(db)));
  const limit = await maxSeconds();
  const elapsed = elapsedOf(s);
  return {
    id: Number(s.id),
    status: s.status,
    title: s.title,
    startedAt: s.started_at,
    viewers: realtime.shownCount(Number(s.id)),
    disconnected: !!s.disconnected_at,
    elapsedSeconds: elapsed,
    limitSeconds: limit,
    remainingSeconds: limit && s.started_at ? Math.max(0, limit - elapsed) : null,
    ticket: await ticketInfoOf(s.ticket_gift_id),
    presenceMinutes: Number((await getSettings(db)).presence_check_minutes) || 0,
    snapshotRequested: require('./liveSnap').takePending(s.id),
    pkInvites: await pk.invitesFor(hostId),
  };
}

async function sendChat(userId, id, bodyRaw, replyToRaw = null) {
  const body = String(bodyRaw || '').trim();
  if (!body) throw badRequest('Pesan kosong');
  if (body.length > CHAT_MAX) throw badRequest(`Pesan maksimal ${CHAT_MAX} karakter`);
  const s = await load(id, userId);
  if (s.status !== 'live') throw conflict('Siaran tidak sedang berlangsung', 'NOT_LIVE');
  if (!(await hasAccess(s, userId))) throw new ApiError(403, 'TICKET_REQUIRED', 'Beli tiket dulu untuk masuk room ini');
  if (containsContact(body)) throw new ApiError(422, 'CONTACT_BLOCKED', 'Dilarang membagikan nomor HP, link, atau akun sosial media');
  const last = lastChatAt.get(userId) || 0;
  if (Date.now() - last < CHAT_GAP_MS) throw new ApiError(429, 'TOO_FAST', 'Terlalu cepat, tunggu sebentar');
  lastChatAt.set(userId, Date.now());

  const { rows } = await db.query(`SELECT id, display_name, avatar_url, role, topup_total, ${weekIncomeSql('users.id')} AS week_income FROM users WHERE id = $1`, [userId]);
  const u = rows[0];
  const settings = await getSettings(db);
  // Tag / balas pengguna lain di room: nama ditampilkan "@Nama" di depan pesan dan disorot untuk yang di-tag
  let mention;
  const replyTo = Number(replyToRaw);
  if (Number.isSafeInteger(replyTo) && replyTo > 0 && replyTo !== userId) {
    const { rows: m } = await db.query(`SELECT id, display_name FROM users WHERE id = $1 AND status = 'active'`, [replyTo]);
    if (m.length) mention = { id: Number(m[0].id), displayName: Number(m[0].id) === Number(s.host_id) && mystery.active(s) ? mystery.MASK_NAME : m[0].display_name };
  }
  const message = {
    id: crypto.randomBytes(6).toString('hex'),
    at: new Date().toISOString(),
    body,
    ...(mention ? { mention } : {}),
    user: {
      id: Number(u.id),
      // Host Misteri: nama & foto host disembunyikan di obrolan
      displayName: Number(u.id) === Number(s.host_id) && mystery.active(s) ? mystery.MASK_NAME : u.display_name,
      avatarUrl: Number(u.id) === Number(s.host_id) && mystery.active(s) ? null : u.avatar_url,
      role: u.role,
      isHost: Number(u.id) === Number(s.host_id),
      // host: level dari penghasilan 7 hari (lencana level host); pengguna: level dari total top up
      level: u.role === 'host' ? levelOf(Number(u.week_income || 0), settings.host_level_thresholds) : levelOf(Number(u.topup_total || 0), settings.level_thresholds),
      vip: u.role === 'host' ? 0 : vipOf(Number(u.topup_total || 0), settings.vip_thresholds),
    },
  };
  const buf = chatBuffers.get(Number(s.id)) || [];
  buf.push(message);
  if (buf.length > CHAT_KEEP) buf.shift();
  chatBuffers.set(Number(s.id), buf);
  realtime.emitLive(Number(s.id), 'live:chat', { id: Number(s.id), message });
  return message;
}

/** Penonton baru masuk room: umumkan ke seisi room (nama + tingkat VIP 0-5 untuk efek masuk). */
/**
 * Kemenangan game Taman: satu baris di obrolan HANYA di room tempat pemain bermain, dan satu pil hijau di semua room live.
 * n = { roundId, liveId, userId, displayName, avatarUrl, coins }
 */
/** Baris pengumuman sistem di obrolan satu room (mis. Host Misteri). */
function pushSystemChat(liveId, body) {
  const id = Number(liveId);
  const message = {
    id: crypto.randomBytes(6).toString('hex'),
    at: new Date().toISOString(),
    body,
    system: true,
    user: { id: 0, displayName: 'Amora', avatarUrl: null, role: 'system', isHost: false, level: null },
  };
  const buf = chatBuffers.get(id) || [];
  buf.push(message);
  if (buf.length > CHAT_KEEP) buf.shift();
  chatBuffers.set(id, buf);
  realtime.emitLive(id, 'live:chat', { id, message });
}

function postParkWin(n) {
  const id = Number(n.liveId);
  const user = { id: n.userId, displayName: n.displayName, avatarUrl: n.avatarUrl, role: 'user', isHost: false, level: null };
  const message = {
    id: `pk${n.roundId}-${n.userId}`,
    at: new Date().toISOString(),
    body: `Selamat ${n.displayName} mendapatkan ${n.coins} coin dari game ${n.game || 'Gready Park'}`,
    parkWin: { coins: n.coins, game: n.game || 'Gready Park' },
    user,
  };
  const buf = chatBuffers.get(id) || [];
  buf.push(message);
  if (buf.length > CHAT_KEEP) buf.shift();
  chatBuffers.set(id, buf);
  realtime.emitLive(id, 'live:chat', { id, message });
  // Pil hijau tampil di SEMUA room live (seperti pengumuman gift besar); baris obrolan di atas hanya di room tempat bermain
  const announce = { key: message.id, kind: 'park', liveId: id, from: { id: n.userId, displayName: n.displayName }, coins: n.coins, gift: { name: n.game || 'Gready Park', icon: null, imageUrl: null } };
  db.query(`SELECT DISTINCT host_id FROM live_streams WHERE status = 'live'`)
    .then(({ rows }) => realtime.emitAllLive('live:announce', announce, rows.map((r) => Number(r.host_id))))
    .catch((e) => console.error('park announce', e.message));
}

async function announceJoin(id, userId) {
  const { rows } = await db.query(`SELECT id, display_name, avatar_url, role, topup_total FROM users WHERE id = $1`, [userId]);
  if (!rows.length || rows[0].role === 'host') return;
  const settings = await getSettings(db);
  const vip = vipOf(Number(rows[0].topup_total || 0), settings.vip_thresholds);
  const ev = {
    id: Number(id),
    key: crypto.randomBytes(6).toString('hex'),
    at: new Date().toISOString(),
    user: { id: Number(rows[0].id), displayName: rows[0].display_name, avatarUrl: rows[0].avatar_url, vip, level: levelOf(Number(rows[0].topup_total || 0), settings.level_thresholds), fx: vip > 0 && settings.vip_entry_fx && settings.vip_entry_fx[vip - 1] && settings.vip_entry_fx[vip - 1].url ? { url: settings.vip_entry_fx[vip - 1].url, blend: !!settings.vip_entry_fx[vip - 1].blend } : null },
  };
  await db.query(`INSERT INTO live_viewers (stream_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [id, userId]).catch(() => {});
  const jb = joinBuffers.get(Number(id)) || [];
  jb.push(ev);
  if (jb.length > 12) jb.shift();
  joinBuffers.set(Number(id), jb);
  realtime.emitLive(Number(id), 'live:joined', ev);
}

/**
 * Profil mini seorang penonton yang sedang berada di room (untuk daftar penonton). Hanya penonton di room ini yang bisa dilihat,
 * data terbatas: nama, ID, avatar + bingkai, level, VIP, negara, umur, bio, jumlah pengikut, dan kontribusi gift di siaran ini
 * (host: diamond yang ia terima, penonton: koin).
 */
async function viewerProfile(requesterId, id, targetId) {
  const s = await watchable(requesterId, id);
  if (!s) throw notFound('Siaran tidak ditemukan');
  const isHost = Number(s.host_id) === requesterId;
  const settings = await getSettings(db);
  const bot = liveBots.findBot(Number(s.id), targetId, liveBots.countFor(s, settings));
  if (bot) {
    return { id: bot.id, displayName: bot.displayName, avatarUrl: bot.avatarUrl, verified: false, level: bot.level, vip: 0, checkinFrame: 0, frameChoice: null, countryCode: bot.countryCode, age: bot.age, bio: null, followers: 0, following: 0, contribution: 0, unit: isHost ? 'diamond' : 'coin', bot: true };
  }
  if (!realtime.liveViewerIds(id).includes(Number(targetId))) throw notFound('Penonton tidak ada di room ini');
  const { rows } = await db.query(
    `SELECT u.*, (SELECT COUNT(*) FROM follows WHERE followee_id = u.id)::int AS followers,
            (SELECT COUNT(*) FROM follows WHERE follower_id = u.id)::int AS following,
            (SELECT COALESCE(SUM(coins), 0) FROM live_gift_log WHERE stream_id = $2 AND user_id = u.id)::bigint AS coins,
            (SELECT COALESCE(SUM(host_diamonds), 0) FROM live_gift_log WHERE stream_id = $2 AND user_id = u.id)::bigint AS diamonds
     FROM users u WHERE u.id = $1 AND u.status = 'active'`,
    [targetId, id]
  );
  if (!rows.length) throw notFound('Penonton tidak ditemukan');
  const u = rows[0];
  const total = Number(u.topup_total || 0);
  const birth = u.birth_date ? new Date(u.birth_date) : null;
  const age = birth ? Math.floor((Date.now() - birth.getTime()) / (365.25 * 86400000)) : null;
  return {
    id: Number(u.id),
    displayName: u.display_name,
    avatarUrl: u.avatar_url,
    verified: !!u.verified,
    level: levelOf(total, settings.level_thresholds),
    vip: vipOf(total, settings.vip_thresholds),
    checkinFrame: u.checkin_frame_until && new Date(u.checkin_frame_until) > new Date() ? Number(u.checkin_frame) : 0,
    frameChoice: u.frame_choice || null,
    countryCode: u.country_code ? u.country_code.trim() : null,
    age,
    bio: u.bio || null,
    followers: u.followers,
    following: u.following,
    contribution: Number(isHost ? u.diamonds : u.coins),
    unit: isHost ? 'diamond' : 'coin',
  };
}

/** Ringkasan siaran yang sudah berakhir untuk host pemiliknya: durasi, pendapatan gift, penonton, pengirim gift, pengikut baru. */
async function summary(hostId, id) {
  const { rows } = await db.query(
    `SELECT s.*, u.display_name, u.avatar_url FROM live_streams s JOIN users u ON u.id = s.host_id WHERE s.id = $1 AND s.host_id = $2`,
    [id, hostId]
  );
  if (!rows.length) throw notFound('Siaran tidak ditemukan');
  const s = rows[0];
  if (s.status !== 'ended') throw conflict('Siaran masih berlangsung', 'LIVE_ACTIVE');
  const end = s.ended_at || new Date();
  const start = s.started_at || s.created_at;
  const [{ rows: vw }, { rows: gf }, { rows: fo }] = await Promise.all([
    db.query(`SELECT COUNT(*)::int AS n FROM live_viewers WHERE stream_id = $1`, [id]),
    db.query(`SELECT COUNT(DISTINCT user_id)::int AS n FROM live_gift_log WHERE stream_id = $1`, [id]),
    db.query(`SELECT COUNT(*)::int AS n FROM follows WHERE followee_id = $1 AND created_at >= $2 AND created_at <= $3`, [hostId, start, end]),
  ]);
  return {
    id: Number(s.id),
    title: s.title,
    host: { id: hostId, displayName: s.display_name, avatarUrl: s.avatar_url },
    endedReason: s.ended_reason,
    durationSeconds: s.started_at ? Math.max(0, Math.round((new Date(end).getTime() - new Date(s.started_at).getTime()) / 1000)) : 0,
    giftDiamonds: Number(s.gift_diamonds),
    viewers: vw[0].n,
    peakViewers: Number(s.peak_viewers),
    gifters: gf[0].n,
    newFollowers: fo[0].n,
  };
}

/** Riwayat siaran host: 30 siaran terakhir yang sudah berakhir, ditambah total 7 dan 30 hari terakhir. */
async function history(hostId) {
  const [{ rows }, { rows: tot }] = await Promise.all([
    db.query(
      `SELECT s.id, s.title, s.started_at, s.ended_at, s.ended_reason, s.peak_viewers, s.gift_diamonds,
         (SELECT COUNT(*) FROM live_viewers v WHERE v.stream_id = s.id)::int AS viewers,
         (SELECT COUNT(DISTINCT g.user_id) FROM live_gift_log g WHERE g.stream_id = s.id)::int AS gifters,
         (SELECT COUNT(*) FROM follows f WHERE f.followee_id = s.host_id AND f.created_at BETWEEN s.started_at AND COALESCE(s.ended_at, now()))::int AS new_followers
       FROM live_streams s
       WHERE s.host_id = $1 AND s.status = 'ended' AND s.started_at IS NOT NULL
       ORDER BY s.started_at DESC LIMIT 300`,
      [hostId]
    ),
    db.query(
      `SELECT
         COUNT(*) FILTER (WHERE started_at > now() - interval '7 days')::int AS c7,
         COALESCE(SUM(EXTRACT(EPOCH FROM (ended_at - started_at))) FILTER (WHERE started_at > now() - interval '7 days'), 0)::bigint AS s7,
         COALESCE(SUM(gift_diamonds) FILTER (WHERE started_at > now() - interval '7 days'), 0)::bigint AS d7,
         COALESCE(MAX(peak_viewers) FILTER (WHERE started_at > now() - interval '7 days'), 0)::int AS p7,
         COUNT(*)::int AS c30,
         COALESCE(SUM(EXTRACT(EPOCH FROM (ended_at - started_at))), 0)::bigint AS s30,
         COALESCE(SUM(gift_diamonds), 0)::bigint AS d30,
         COALESCE(MAX(peak_viewers), 0)::int AS p30
       FROM live_streams
       WHERE host_id = $1 AND status = 'ended' AND started_at IS NOT NULL AND ended_at IS NOT NULL AND started_at > now() - interval '30 days'`,
      [hostId]
    ),
  ]);
  const t = tot[0];
  const dur = (s) => (s.started_at && s.ended_at ? Math.max(0, Math.round((new Date(s.ended_at).getTime() - new Date(s.started_at).getTime()) / 1000)) : 0);
  return {
    totals: {
      week: { count: t.c7, seconds: Number(t.s7), giftDiamonds: Number(t.d7), peakViewers: t.p7 },
      month: { count: t.c30, seconds: Number(t.s30), giftDiamonds: Number(t.d30), peakViewers: t.p30 },
    },
    items: rows.map((s) => ({
      id: Number(s.id),
      title: s.title,
      startedAt: s.started_at,
      endedAt: s.ended_at,
      durationSeconds: dur(s),
      endedReason: s.ended_reason,
      peakViewers: Number(s.peak_viewers),
      viewers: s.viewers,
      gifters: s.gifters,
      giftDiamonds: Number(s.gift_diamonds),
      newFollowers: s.new_followers,
    })),
  };
}

/** Rincian satu siaran dalam riwayat: ringkasan + 5 pengirim gift terbesar (diamond yang diterima host dari masing-masing). */
async function historyDetail(hostId, id) {
  const base = await summary(hostId, id);
  const { rows } = await db.query(
    `SELECT u.id, u.display_name, u.avatar_url, SUM(g.host_diamonds)::bigint AS diamonds
     FROM live_gift_log g JOIN users u ON u.id = g.user_id
     WHERE g.stream_id = $1 GROUP BY u.id ORDER BY diamonds DESC, u.id LIMIT 5`,
    [id]
  );
  return { ...base, topGifters: rows.map((r) => ({ user: { id: Number(r.id), displayName: r.display_name, avatarUrl: r.avatar_url }, diamonds: Number(r.diamonds) })) };
}

const MAX_GIFT_COUNT = 999;

/** Penonton mengirim gift di room live: koin penonton dipotong, diamond host bertambah, animasi dikirim ke seisi room. */
async function sendGift(userId, id, giftIdRaw, countRaw, lucky = null, opts = {}) {
  // Lucky Box: gift sudah diundi di luar (lucky = { gift, price, hostDiamonds, dailyLimit }), pengguna membayar harga kotak
  const giftId = lucky ? Number(lucky.gift.id) : v.id(giftIdRaw, 'giftId');
  const count = lucky ? 1 : v.int(countRaw ?? 1, 'Jumlah', { min: 1, max: MAX_GIFT_COUNT });
  const s = await load(id, userId);
  if (s.status !== 'live') throw conflict('Siaran tidak sedang berlangsung', 'NOT_LIVE');
  const hostId = Number(s.host_id);
  if (hostId === userId) throw forbidden('Host tidak bisa mengirim gift ke siarannya sendiri');
  // Room tiket: yang belum punya tiket hanya boleh mengirim gift tiketnya (gift itu sekaligus menjadi tiket)
  const ticketNeeded = !!s.ticket_gift_id && !(await hasAccess(s, userId));
  // Lucky Box tidak bisa dipakai untuk membeli tiket (gift tiket yang keluar dari kotak hanya seharga kotak)
  if (ticketNeeded && (lucky || giftId !== Number(s.ticket_gift_id))) throw new ApiError(403, 'TICKET_REQUIRED', 'Beli tiket dulu untuk masuk room ini');

  await pk.checkLimit(Number(id), userId, giftId, count, lucky);
  const result = await db.tx(async (client) => {
    await safety.assertNotBlocked(client, userId, hostId);
    if (lucky) await require('./lucky').consume(client, userId, hostId, 'live', lucky);
    const { rows: gr } = await client.query(`SELECT * FROM gifts WHERE id = $1 AND active`, [giftId]);
    if (!gr.length) throw notFound('Gift tidak ditemukan');
    const gift = gr[0];
    const total = Number(gift.price) * count;
    await assertVipForGift(client, userId, gift.vip_min, await getSettings(client));
    if (!Number.isSafeInteger(total)) throw badRequest('Jumlah terlalu besar');
    const settings = await getSettings(client);
    const jp = !lucky && !!gift.jackpot;
    await wallet.lockUsers(client, [userId, hostId]);
    if (jp) await jackpot.assertSpend(client, userId, total, settings);
    // siaran bisa berakhir selagi menunggu giliran kunci: pastikan masih live
    const { rows: still } = await client.query(`SELECT 1 FROM live_streams WHERE id = $1 AND status = 'live' FOR UPDATE`, [id]);
    if (!still.length) throw conflict('Siaran tidak sedang berlangsung', 'NOT_LIVE');
    const paid = lucky ? lucky.price : total; // Lucky Box: yang dibayar = harga kotak
    await wallet.debitCoins(client, userId, paid, lucky ? 'lucky_box' : 'gift_send', { type: 'live', id: Number(id) });
    const { host } = lucky
      ? await wallet.payHostValue(client, hostId, paid, lucky.hostDiamonds, 'gift', { type: 'live', id: Number(id) })
      : await wallet.payHost(client, hostId, total, settings, 'gift', { type: 'live', id: Number(id) }, { share: Number(jp ? settings.jackpot_host_share : settings.gift_host_share), multiplier: jp ? 1 : Number(gift.host_multiplier) || 1 });
    const jackpotRes = jp ? await jackpot.settle(client, { userId, hostId, gift, count, total, hostDiamonds: host, ctx: 'live', ref: { type: 'live', id: Number(id) }, settings }) : null;
    await client.query(`UPDATE live_streams SET gift_coins = gift_coins + $2, gift_diamonds = gift_diamonds + $3 WHERE id = $1`, [id, paid, host]);
    await client.query(`INSERT INTO live_gift_log (stream_id, user_id, coins, host_diamonds, gift_id, gift_count) VALUES ($1, $2, $3, $4, $5, $6)`, [id, userId, paid, host, giftId, count]);
    if (ticketNeeded) await client.query(`INSERT INTO live_tickets (stream_id, user_id, gift_id, paid) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, [id, userId, giftId, paid]);
    return { gift, total, paid, hostIncome: host, jackpot: jackpotRes };
  });

  const { rows: ur } = await db.query(`SELECT display_name, avatar_url, topup_total FROM users WHERE id = $1`, [userId]);
  const gs = await getSettings(db);
  const giftLevel = levelOf(Number(ur[0].topup_total || 0), gs.level_thresholds);
  const giftVip = vipOf(Number(ur[0].topup_total || 0), gs.vip_thresholds);
  const g = result.gift;
  const payload = {
    id: Number(id),
    from: { id: userId, displayName: ur[0].display_name, avatarUrl: ur[0].avatar_url },
    count,
    hostIncome: result.hostIncome,
    gift: {
      id: Number(g.id),
      name: g.name,
      icon: g.icon,
      imageUrl: g.image_url,
      animationUrl: g.animation_url,
      animationBlend: !!g.animation_blend,
      animationAlphaUrl: g.animation_alpha_url || null,
      animationAlphaLayout: g.animation_alpha_layout || null,
      soundUrl: g.sound_url,
      category: g.category,
      price: Number(g.price),
      jackpot: !!g.jackpot,
    },
    key: crypto.randomBytes(6).toString('hex'),
  };
  realtime.emitLive(Number(id), 'live:gift', payload);
  // Baris di obrolan live supaya semua orang tahu siapa mengirim apa
  const message = {
    id: payload.key,
    at: new Date().toISOString(),
    body: `🎁 mengirim ${g.name} x${count}`,
    gift: true,
    // Lucky Gift: baris "mengirim" tidak ditampilkan di obrolan (hanya ucapan kemenangan); tetap disimpan agar gift yang terlewat bisa diputar ulang
    quiet: !!result.jackpot || !!lucky,
    // Rincian gift supaya layar yang baru tersambung kembali (mis. app host dibuka lagi) bisa menampilkan gift yang terlewat
    giftInfo: { ...payload.gift, count, hostIncome: result.hostIncome },
    user: { id: userId, displayName: ur[0].display_name, avatarUrl: ur[0].avatar_url, role: 'user', isHost: false, level: giftLevel, vip: giftVip },
  };
  const buf = chatBuffers.get(Number(id)) || [];
  buf.push(message);
  if (buf.length > CHAT_KEEP) buf.shift();
  chatBuffers.set(Number(id), buf);
  realtime.emitLive(Number(id), 'live:chat', { id: Number(id), message: { ...message, giftInfo: { ...message.giftInfo, hostIncome: undefined } } });
  // Pengumuman global (pil di semua ruang live): gift besar atau kemenangan Lucky besar
  {
    const who = { id: userId, displayName: ur[0].display_name };
    const gi = { name: g.name, icon: g.icon, imageUrl: g.image_url };
    const liveHosts = async () => (await db.query(`SELECT DISTINCT host_id FROM live_streams WHERE status = 'live'`)).rows.map((r) => Number(r.host_id));
    if (Number(gs.announce_gift_min) > 0 && result.paid >= Number(gs.announce_gift_min)) {
      realtime.emitAllLive('live:announce', { key: payload.key, kind: 'gift', liveId: Number(id), from: who, coins: result.paid, gift: gi }, await liveHosts());
    }
    if (Number(gs.announce_lucky_min) > 0 && result.jackpot && result.jackpot.winCoins >= Number(gs.announce_lucky_min)) {
      realtime.emitAllLive('live:announce', { key: payload.key + 'w', kind: 'lucky', liveId: Number(id), from: who, coins: result.jackpot.winCoins, gift: gi }, await liveHosts());
    }
  }
  // Lucky Box: ucapan selamat untuk semua orang di room (gift yang keluar beserta nilainya).
  // Buka beruntun (combo): ucapan digabung satu baris oleh openLuckyBoxes, jadi di sini dilewati.
  if (lucky && !opts.quietBox) {
    pushBoxMsg(Number(id), hostId, payload.key + 'b', message.user, ur[0].display_name, [{ name: g.name, icon: g.icon, imageUrl: g.image_url, price: Number(g.price), count: 1 }], result.hostIncome, 1);
  }
  // Lucky Gift menang besar (>= lucky_chat_min): satu baris di obrolan live untuk semua orang.
  // Nilai di obrolan = nilai kemenangan yang sama dengan pil (tiap kemenangan berdiri sendiri, tidak dijumlah beruntun)
  const chatMin = Number(gs.lucky_chat_min || 0);
  const winRun = result.jackpot && result.jackpot.winCoins > 0 && (chatMin <= 0 || result.jackpot.winCoins >= chatMin) ? { total: result.jackpot.winCoins, best: result.jackpot.bestMult } : null;
  // Kemenangan kecil: pil sementara di layar semua orang di room (tidak masuk obrolan)
  if (result.jackpot && result.jackpot.winCoins > 0 && result.jackpot.winCoins < Number(gs.lucky_chat_min || 0) && result.jackpot.winCoins >= Number(gs.lucky_ticker_min || 0)) {
    realtime.emitLive(Number(id), 'live:luckywin', { id: Number(id), from: { id: userId, displayName: ur[0].display_name }, giftName: g.name, win: result.jackpot.winCoins, best: result.jackpot.bestMult });
  }
  if (winRun) {
    const winMsg = {
      id: payload.key + 'w',
      at: new Date().toISOString(),
      body: `Selamat ${ur[0].display_name} mendapatkan ${winRun.total} dari ${g.name} x${winRun.best}`,
      winInfo: { coins: winRun.total, bestMult: winRun.best, giftName: g.name, icon: g.icon, imageUrl: g.image_url },
      user: message.user,
    };
    const wbuf = chatBuffers.get(Number(id)) || [];
    wbuf.push(winMsg);
    if (wbuf.length > CHAT_KEEP) wbuf.shift();
    chatBuffers.set(Number(id), wbuf);
    realtime.emitLive(Number(id), 'live:chat', { id: Number(id), message: winMsg });
  }
  // Host melihat ringkasan Lucky Gift per pengirim (jumlah kirim dan total menang); app host menggabungkannya jadi satu baris
  if (result.jackpot) {
    realtime.emitTo(hostId, 'live:luckysum', { id: Number(id), from: { id: userId, displayName: ur[0].display_name }, giftName: g.name, count, win: result.jackpot.winCoins });
  }
  pk.addScore(Number(id), userId, result.paid).catch((e) => console.error('[pk]', e.message));
  realtime.emitTo(hostId, 'wallet:update', await wallet.balances(db, hostId));
  const b = await wallet.balances(db, userId);
  realtime.emitTo(userId, 'wallet:update', b);
  // Buka WA di room live: penonton yang baru mencapai target host langsung mendapat nomornya
  const wa = await require('./liveWa').unlockIfReached(Number(id), userId).catch((e) => (console.error('[live-wa]', e.message), null));
  await mystery.afterGift(Number(id)).catch((e) => console.error('[mystery]', e.message));
  return { ok: true, key: payload.key, coins: b.coins, hostIncome: result.hostIncome, jackpot: result.jackpot, waUnlocked: wa };
}

/** Baris ucapan Lucky Box di obrolan live. items = gift yang keluar (sudah dikelompokkan), boxes = jumlah kotak yang dibuka. */
function pushBoxMsg(id, hostId, key, user, name, items, hostIncome, boxes) {
  const value = items.reduce((a, it) => a + it.price * it.count, 0);
  const best = items.reduce((a, it) => (it.price > a.price ? it : a), items[0]);
  const list = items.map((it) => `${it.name} x${it.count}`).join(', ');
  const boxMsg = {
    id: key,
    at: new Date().toISOString(),
    body: boxes > 1 ? `Selamat! ${name} membuka ${boxes} Lucky Box dan mendapatkan ${list} senilai ${value} untuk host!` : `Selamat! ${name} mendapatkan ${list} senilai ${value} dari Lucky Box untuk host!`,
    boxInfo: { gift: { name: best.name, icon: best.icon, imageUrl: best.imageUrl }, value, hostIncome, boxes, items: items.map((it) => ({ name: it.name, count: it.count })) },
    user,
  };
  const bbuf = chatBuffers.get(id) || [];
  bbuf.push(boxMsg);
  if (bbuf.length > CHAT_KEEP) bbuf.shift();
  chatBuffers.set(id, bbuf);
  // penonton melihat nilai gift (koin); host melihat diamond yang benar-benar ia terima
  realtime.emitLiveExcept(id, 'live:chat', { id, message: { ...boxMsg, boxInfo: { ...boxMsg.boxInfo, hostIncome: undefined } } }, hostId);
  realtime.emitTo(hostId, 'live:chat', { id, message: boxMsg });
}

const MAX_BOX_COMBO = 99;

/**
 * Buka Lucky Box beruntun (combo): tiap kotak diundi dan dikirim sendiri-sendiri (bayar, batas harian, bagian host seperti biasa).
 * Bila koin habis / batas harian tercapai di tengah jalan, kotak yang sudah terbuka tetap berlaku dan sisanya dibatalkan.
 */
async function openLuckyBoxes(userId, id, countRaw) {
  const n = v.int(countRaw ?? 1, 'Jumlah', { min: 1, max: MAX_BOX_COMBO });
  const luckySvc = require('./lucky');
  const prizes = [];
  let last = null;
  let stopped = null;
  for (let i = 0; i < n; i += 1) {
    try {
      const lucky = await luckySvc.pick();
      const r = await sendGift(userId, id, null, 1, lucky, { quietBox: n > 1 });
      prizes.push({ giftId: Number(lucky.gift.id), key: r.key, hostIncome: r.hostIncome, gift: lucky.gift });
      last = r;
    } catch (e) {
      if (!prizes.length) throw e;
      stopped = { code: e.code || 'ERROR', message: e.message };
      break;
    }
  }
  if (n > 1) {
    const { rows: ur } = await db.query(`SELECT display_name, avatar_url, topup_total FROM users WHERE id = $1`, [userId]);
    const { rows: hr } = await db.query(`SELECT host_id FROM live_streams WHERE id = $1`, [id]);
    const gs = await getSettings(db);
    const groups = new Map();
    for (const p of prizes) {
      const k = p.giftId;
      const cur = groups.get(k) || { name: p.gift.name, icon: p.gift.icon, imageUrl: p.gift.image_url, price: Number(p.gift.price), count: 0 };
      cur.count += 1;
      groups.set(k, cur);
    }
    const items = [...groups.values()].sort((a, b) => b.price - a.price);
    const total = ur[0].topup_total || 0;
    const user = { id: userId, displayName: ur[0].display_name, avatarUrl: ur[0].avatar_url, role: 'user', isHost: false, level: levelOf(Number(total), gs.level_thresholds), vip: vipOf(Number(total), gs.vip_thresholds) };
    const hostIncome = prizes.reduce((a, p) => a + Number(p.hostIncome || 0), 0);
    pushBoxMsg(Number(id), Number(hr[0].host_id), crypto.randomBytes(6).toString('hex') + 'b', user, ur[0].display_name, items, hostIncome, prizes.length);
  }
  return {
    ok: true,
    opened: prizes.length,
    requested: n,
    stopped,
    coins: last.coins,
    hostIncome: prizes.reduce((a, p) => a + Number(p.hostIncome || 0), 0),
    prizes: prizes.map((p) => ({ giftId: p.giftId, key: p.key })),
    // kompatibel dengan app lama (satu kotak)
    key: prizes[0].key,
    prizeGiftId: prizes[0].giftId,
  };
}

// ---- Admin ----
async function adminList() {
  const { rows } = await db.query(
    `SELECT s.*, u.display_name, u.username, g.name AS ticket_name, g.price AS ticket_price,
       (SELECT COUNT(*) FROM live_tickets t WHERE t.stream_id = s.id AND t.paid > 0)::int AS tickets_sold,
       (SELECT COALESCE(SUM(t.paid), 0) FROM live_tickets t WHERE t.stream_id = s.id)::bigint AS tickets_coins
     FROM live_streams s JOIN users u ON u.id = s.host_id LEFT JOIN gifts g ON g.id = s.ticket_gift_id
     WHERE s.status <> 'ended' OR s.ended_at > now() - interval '7 days' ORDER BY (s.status <> 'ended') DESC, s.created_at DESC LIMIT 60`
  );
  return rows.map((s) => ({
    id: Number(s.id),
    hostId: Number(s.host_id),
    hostName: s.display_name,
    hostUsername: s.username,
    title: s.title,
    status: s.status,
    viewers: realtime.liveCount(Number(s.id)),
    peakViewers: Math.max(Number(s.peak_viewers), peaks.get(Number(s.id)) || 0),
    startedAt: s.started_at,
    endedAt: s.ended_at,
    endedReason: s.ended_reason,
    endedNote: s.ended_note,
    // room tiket: gift tiket, harga, jumlah tiket terjual, dan total koin tiket
    ticket: s.ticket_name ? { name: s.ticket_name, price: Number(s.ticket_price) } : null,
    ticketsSold: s.tickets_sold,
    ticketsCoins: Number(s.tickets_coins),
  }));
}

module.exports = {
  openLuckyBoxes,
  stats,
  agoraInfo,
  rtcInfo,
  providerForHost,
  lkAuto,
  viewerProfile,
  summary,
  history,
  historyDetail,
  announceJoin,
  postParkWin,
  pushSystemChat,
  sendGift,
  enforceLimits,
  setTitle,
  setNote,
  setTicket,
  viewerList,
  start,
  authorize,
  end,
  endByHost,
  syncOnce,
  syncFromPaths,
  notifyFollowers,
  listLive,
  liveIdMap,
  liveInfoMap,
  detail,
  watchable,
  previewable,
  notePeak,
  hostCurrent,
  heartbeat,
  syncAgora,
  sendChat,
  adminList,
  DROP_GRACE_MS,
};
