const crypto = require('crypto');

/**
 * Mesin game "Slot 77": 3 gulungan, 1 garis bayar (tengah). Tiap gulungan memakai bobot simbol yang sama.
 * Menang: tiga simbol sama (pengali per simbol), atau buah ceri di tempat mana pun (1 ceri x1, 2 ceri x5).
 * Bobot dan pengali dipilih agar RTP tepat 95,0% (dihitung ulang di tes).
 */
const SYMBOLS = ['seven', 'bar3', 'bar2', 'bar1', 'bell', 'grape', 'orange', 'cherry', 'lemon'];
const WEIGHTS = [2, 3, 4, 5, 6, 8, 10, 10, 12];
// Pengali tiga simbol sama (urut SYMBOLS; lemon tidak membayar)
const TRIPLE = [250, 100, 60, 40, 30, 20, 15, 10, 0];
const CHERRY = SYMBOLS.indexOf('cherry');
const CHERRY_ONE = 1;
const CHERRY_TWO = 5;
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
  const n = reels.filter((x) => x === CHERRY).length;
  return n === 2 ? CHERRY_TWO : n === 1 ? CHERRY_ONE : 0;
}

function spin(bet) {
  const reels = [pick(), pick(), pick()];
  const mult = multOf(reels);
  return { reels, mult, win: Math.floor(bet * mult) };
}

/** RTP persis dari semua kombinasi (untuk tes dan panel admin) */
function rtp() {
  let sum = 0;
  for (let a = 0; a < 9; a++) for (let b = 0; b < 9; b++) for (let c = 0; c < 9; c++) sum += ((WEIGHTS[a] * WEIGHTS[b] * WEIGHTS[c]) / TOTAL ** 3) * multOf([a, b, c]);
  return sum;
}

module.exports = { SYMBOLS, WEIGHTS, TRIPLE, CHERRY_ONE, CHERRY_TWO, spin, multOf, rtp };
