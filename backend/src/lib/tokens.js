const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../config');
const db = require('../db');

function signAccessToken(user) {
  const claims = { sub: String(user.id), role: user.role };
  if (user.session_sid) claims.sid = user.session_sid; // satu perangkat aktif per akun
  return jwt.sign(claims, config.jwtSecret, {
    expiresIn: config.accessTokenTtl,
  });
}

function verifyAccessToken(token) {
  const payload = jwt.verify(token, config.jwtSecret);
  // Token agency tidak boleh dipakai sebagai token pengguna (id agency bisa sama dengan id pengguna)
  if (payload.typ === 'agency') throw new jwt.JsonWebTokenError('token agency');
  return { id: Number(payload.sub), role: payload.role, sid: payload.sid || null };
}

// Token khusus panel agency (masa berlaku 12 jam, tanpa refresh token)
function signAgencyToken(agency) {
  return jwt.sign({ sub: String(agency.id), typ: 'agency' }, config.jwtSecret, { expiresIn: '12h' });
}

function verifyAgencyToken(token) {
  const payload = jwt.verify(token, config.jwtSecret);
  if (payload.typ !== 'agency') throw new jwt.JsonWebTokenError('bukan token agency');
  return { id: Number(payload.sub), issuedAt: payload.iat };
}

const hash = (token) => crypto.createHash('sha256').update(token).digest('hex');

// Refresh token acak (bukan JWT), disimpan dalam bentuk hash di database
async function issueRefreshToken(userId, client = db, sid) {
  if (sid === undefined) {
    const { rows } = await client.query(`SELECT session_sid FROM users WHERE id = $1`, [userId]);
    sid = rows.length ? rows[0].session_sid : null;
  }
  const token = crypto.randomBytes(48).toString('base64url');
  await client.query(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, sid)
     VALUES ($1, $2, now() + make_interval(days => $3), $4)`,
    [userId, hash(token), config.refreshTokenDays, sid]
  );
  return token;
}

// Tukar refresh token lama dengan yang baru (rotasi). Mengembalikan userId atau null.
async function rotateRefreshToken(token) {
  return db.tx(async (client) => {
    const { rows } = await client.query(
      `DELETE FROM refresh_tokens WHERE token_hash = $1 AND expires_at > now() RETURNING user_id, sid`,
      [hash(token)]
    );
    if (!rows.length) return null;
    const userId = Number(rows[0].user_id);
    const { rows: u } = await client.query(`SELECT session_sid FROM users WHERE id = $1`, [userId]);
    const current = u.length ? u[0].session_sid : null;
    // Akun sudah login di perangkat lain: refresh token perangkat ini tidak berlaku lagi
    if (current && rows[0].sid !== current) return { replaced: true };
    const next = await issueRefreshToken(userId, client, current);
    return { userId, refreshToken: next };
  });
}

async function revokeRefreshToken(token) {
  await db.query(`DELETE FROM refresh_tokens WHERE token_hash = $1`, [hash(token)]);
}

module.exports = { signAgencyToken, verifyAgencyToken, signAccessToken, verifyAccessToken, issueRefreshToken, rotateRefreshToken, revokeRefreshToken };
