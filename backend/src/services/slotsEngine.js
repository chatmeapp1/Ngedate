const crypto = require('crypto');

/**
 * Mesin game "Slot 77": 3 gulungan, 1 garis bayar (tengah). Tiap gulungan memakai bobot simbol yang sama.
 * Menang: tiga simbol sama (pengali per simbol), atau apel di tempat mana pun (1 apel x1, 2 apel x4).
 * Bobot dan pengali dipilih agar RTP sekitar 95% (dihitung persis dari semua kombinasi di tes).
 */
const SYMBOLS = ['seven', 'barRed', 'barBlue', 'barGreen', 'bell', 'grape', 'orange', 'apple'];
const WEIGHTS = [2, 3, 4, 5, 7, 9, 11, 4];
// Pengali tiga simbol sama (urut SYMBOLS)
const TRIPLE = [250, 100, 60, 40, 30, 20, 15, 10];
const APPLE = SYMBOLS.indexOf('apple');
const APPLE_ONE = 1;
const APPLE_TWO = 4;
const TOTAL = WEIGHTS.reduce((a, b) => a + b, 0);

function pick() {
  let r = crypto.randomInt(0, TOTAL);
  for (let i = 0; i < WEIGHTS.length; i++) {
    if (r < WEIGHTS[i]) return i;
    r -= WEIGHTS[i];
  }
  return WEIGHTS.length - 1;
}

/** Pengali untuk tiga simbol hasil (indeks SYMBOLS) */
function multOf(reels) {
  const [a, b, c] = reels;
  if (a === b && b === c) return TRIPLE[a];
  const n = reels.filter((x) => x === APPLE).length;
  return n === 2 ? APPLE_TWO : n === 1 ? APPLE_ONE : 0;
}

function spin(bet) {
  const reels = [pick(), pick(), pick()];
  const mult = multOf(reels);
  return { reels, mult, win: Math.floor(bet * mult) };
}

/** RTP persis dari semua kombinasi (untuk tes dan panel admin) */
function rtp() {
  let sum = 0;
  const n = SYMBOLS.length;
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) for (let c = 0; c < n; c++) sum += ((WEIGHTS[a] * WEIGHTS[b] * WEIGHTS[c]) / TOTAL ** 3) * multOf([a, b, c]);
  return sum;
}

module.exports = { SYMBOLS, WEIGHTS, TRIPLE, APPLE_ONE, APPLE_TWO, spin, multOf, rtp };
