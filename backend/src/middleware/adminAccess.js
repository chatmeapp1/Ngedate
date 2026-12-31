const db = require('../db');
const { forbidden } = require('../lib/errors');

/**
 * Pembagian Owner / Admin biasa untuk /api/admin.
 * Owner: semua. Admin biasa: moderasi harian saja (verifikasi, foto, momen, laporan, live, banner, gift, status akun).
 * Penegakan di server (bukan sekadar menyembunyikan menu).
 */
const OWNER_ONLY = [
  /^\/users\/\d+\/(coins|diamonds|role|reset-password|first-topup|history)$/,
  /^\/(coin-log|diamond-log|rank-rewards|jackpot|lucky|margin|withdrawals|agency-withdrawals|packages|topup-promos|salary|salary-levels|host-tasks|apk|admins|audit|sellers|seller-transfers)(\/|$)/,
];

// Admin biasa boleh membaca/mengubah Pengaturan "Host & Beranda" saja (GET: ditambah dua angka bagi hasil, hanya baca)
const STAFF_SETTINGS_WRITE = ['host_media_price_max', 'host_media_per_day', 'host_video_max_seconds', 'salary_require_live', 'top_host_count', 'host_hot_count', 'host_hot_min_views', 'host_new_days', 'task_reward_moment', 'task_reward_photos', 'task_reward_checkin', 'task_reward_like', 'task_like_target'];
const STAFF_SETTINGS_READ = [...STAFF_SETTINGS_WRITE, 'host_share', 'gift_host_share'];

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

module.exports = { ownerGate, audit, isOwnerOnly, STAFF_SETTINGS_WRITE, STAFF_SETTINGS_READ };
