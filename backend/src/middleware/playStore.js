const { ApiError } = require('../lib/errors');

/**
 * Versi Google Play Store mengirim header x-app-store: play. Fiturnya sama dengan APK, kecuali top up: pembayaran di luar
 * Google Play (DOKU / Midtrans) ditolak di server, karena barang digital di app Play wajib lewat Google Play Billing.
 */
const isPlay = (req) => String(req.headers['x-app-store'] || '').toLowerCase() === 'play';

const BLOCKED = [/^\/api\/packages\/(\d+|promo\/\d+)\/order$/];

function playGate(req, res, next) {
  if (isPlay(req) && BLOCKED.some((re) => re.test(req.baseUrl + req.path))) {
    return next(new ApiError(403, 'PLAY_UNAVAILABLE', 'Di versi Google Play, top up hanya lewat Google Play'));
  }
  next();
}

module.exports = { isPlay, playGate };
