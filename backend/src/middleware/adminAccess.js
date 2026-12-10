const db = require('../db');
const { forbidden } = require('../lib/errors');

/**
 * Pembagian Owner / Admin biasa untuk /api/admin.
 * Owner: semua. Admin biasa: moderasi harian saja (verifikasi, foto, momen, laporan, live, banner, gift, status akun).
 * Penegakan di server (bukan sekadar menyembunyikan menu).
 */
const OWNER_ONLY = [
  /^\/users\/\d+\/(coins|diamonds|role|reset-password|first-topup)$/,
  /^\/(coin-log|diamond-log|rank-rewards|jackpot|lucky|margin|settings|withdrawals|agency-withdrawals|packages|topup-promos|salary|salary-levels|host-tasks|agencies|apk|admins|audit)(\/|$)/,
];

const isOwnerOnly = (path) => OWNER_ONLY.some((re) => re.test(path));

function ownerGate(req, res, next) {
  if (!req.user.isOwner && isOwnerOnly(req.path)) {
    return next(forbidden('Menu ini hanya untuk Owner', 'OWNER_ONLY'));
  }
  next();
}

const SECRET_KEY = /pass|secret|token|key|credential/i;
function summarize(body) {
  if (!body || typeof body !== 'object' || Buffer.isBuffer(body)) return null;
  const clean = {};
  for (const [k, val] of Object.entries(body)) clean[k] = SECRET_KEY.test(k) ? '***' : typeof val === 'string' && val.length > 120 ? val.slice(0, 120) + '…' : val;
  const s = JSON.stringify(clean);
  return s === '{}' ? null : s.slice(0, 500);
}

/** Catat setiap aksi admin yang mengubah data (termasuk yang ditolak), beserta pelakunya. */
function audit(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  res.on('finish', () => {
    db.query(
      `INSERT INTO admin_audit (admin_id, method, path, status, ip, detail) VALUES ($1, $2, $3, $4, $5, $6)`,
      [req.user.id, req.method, req.originalUrl.split('?')[0].slice(0, 200), res.statusCode, String(req.ip || '').slice(0, 64), summarize(req.body)]
    ).catch((e) => console.error('[audit] gagal mencatat:', e.message));
  });
  next();
}

module.exports = { ownerGate, audit, isOwnerOnly };
