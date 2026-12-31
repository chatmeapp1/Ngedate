const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../config');

/**
 * LiveKit (server sendiri). Token masuk room dibuat di server dengan API secret (secret tidak pernah ke app).
 * Room = public_id siaran, identity = id pengguna. Host boleh mengirim video/suara, penonton hanya menonton.
 */
const TOKEN_TTL = 12 * 3600;

function sign(video, identity, ttl = TOKEN_TTL) {
  const now = Math.floor(Date.now() / 1000);
  return jwt.sign(
    { iss: config.livekitApiKey, sub: identity, nbf: now - 10, exp: now + ttl, jti: crypto.randomBytes(8).toString('hex'), video },
    config.livekitApiSecret,
    { algorithm: 'HS256', noTimestamp: false }
  );
}

/** Data masuk room LiveKit untuk app. token null bila API key/secret belum diisi di .env. */
// mic = tamu kursi suara: boleh mengirim suara mikrofon saja
function joinInfo(room, userId, publisher, { mic = false } = {}) {
  const identity = String(Number(userId));
  const grant = { room, roomJoin: true, canPublish: !!publisher || mic, canSubscribe: true, canPublishData: false };
  if (!publisher && mic) grant.canPublishSources = ['microphone'];
  const token = config.livekitApiKey && config.livekitApiSecret ? sign(grant, identity) : null;
  return { url: config.livekitUrl, room, identity, token };
}

/** Alamat API server LiveKit (HTTP). Default: alamat wss yang sama diganti ke https. */
function apiBase() {
  const raw = config.livekitApiUrl || config.livekitUrl || '';
  return raw.replace(/^ws(s?):\/\//, 'http$1://').replace(/\/+$/, '');
}

async function roomService(method, body) {
  if (!config.livekitApiKey || !config.livekitApiSecret || !apiBase()) return false;
  const token = sign({ room: body.room, roomAdmin: true, roomCreate: true }, 'amora-server', 60);
  try {
    const r = await fetch(`${apiBase()}/twirp/livekit.RoomService/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    const text = (await r.text().catch(() => '')).slice(0, 200);
    if (r.ok) console.log(`[livekit] ${method} ${body.room} (HTTP ${r.status})`);
    else console.warn(`[livekit] ${method} ${body.room} gagal: HTTP ${r.status} ${text}`);
    return r.ok;
  } catch (e) {
    console.warn(`[livekit] ${method} ${body.room} gagal: ${e.message}`);
    return false;
  }
}

/** Kursi tamu suara: beri / cabut izin mengirim suara mikrofon untuk satu peserta. */
const updatePermission = (room, identity, mic) =>
  roomService('UpdateParticipant', {
    room,
    identity,
    permission: mic
      ? { canSubscribe: true, canPublish: true, canPublishData: false, canPublishSources: ['MICROPHONE'] }
      : { canSubscribe: true, canPublish: false, canPublishData: false },
  });

/** Siaran berakhir: tutup room sehingga host dan semua penonton terputus. Gagal diam-diam. */
const closeRoom = (room) => roomService('DeleteRoom', { room });

module.exports = { joinInfo, closeRoom, updatePermission, sign, apiBase };
