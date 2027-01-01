const { ApiError } = require('../lib/errors');

/**
 * Versi Google Play Store mengirim header x-app-store: play. Fitur yang dilarang kebijakan Google Play untuk app ini
 * ditolak di server (bukan hanya disembunyikan di app): game taruhan koin, Lucky Box / Lucky Gift (hadiah acak berbayar),
 * transfer koin seller, dan pembayaran top up di luar Google Play.
 */
const isPlay = (req) => String(req.headers['x-app-store'] || '').toLowerCase() === 'play';

const BLOCKED = [
  /^\/api\/(park|patti|luck|gem|slots|candy|jackpot|lucky|seller)(\/|$)/,
  /^\/api\/packages\/(\d+|promo\/\d+)\/order$/,
  /^\/api\/live\/\d+\/lucky$/,
  /^\/api\/conversations\/\d+\/lucky$/,
];

function playGate(req, res, next) {
  if (isPlay(req) && BLOCKED.some((re) => re.test(req.baseUrl + req.path))) {
    return next(new ApiError(403, 'PLAY_UNAVAILABLE', 'Fitur ini tidak tersedia di versi Google Play'));
  }
  next();
}

module.exports = { isPlay, playGate };
