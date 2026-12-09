const crypto = require('crypto');

/**
 * Mesin game "Slot 77": 3 gulungan, 1 garis bayar (tengah), menang dibaca dari kiri ke kanan.
 *  - tiga simbol sama: pengali TRIPLE
 *  - tiga simbol BAR berbeda jenis (campuran): MIXED_BAR
 *  - dua simbol sama dari gulungan 1 dan 2 (gulungan 3 beda): pengali PAIR
 *  - selain itu kalah. Hadiah = taruhan x pengali (dibulatkan ke bawah).
 * Bobot simbol sama di tiap gulungan; RTP dihitung persis dari semua kombinasi (sekitar 96%).
 */
const SYMBOLS = ['seven', 'barRed', 'barBlue', 'barGreen', 'bell', 'grape', 'orange', 'apple'];
const WEIGHTS = [6, 5, 6, 9, 3, 4, 5, 6];
const TRIPLE = [70, 20, 15, 12, 10, 7, 6, 5];
const PAIR = [4, 3.5, 3, 2.5, 2, 1.5, 1, 0.5];
const MIXED_BAR = 4.5;
const BARS = [1, 2, 3];
const TOTAL = WEIGHTS.reduce((a, b) => a + b, 0);

function pick() {
  let r = crypto.randomInt(0, TOTAL);
  for (let i = 0; i < WEIGHTS.length; i++) {
    if (r < WEIGHTS[i]) return i;
    r -= WEIGHTS[i];
  }
  return WEIGHTS.length - 1;
}

/** Hasil untuk tiga simbol (indeks SYMBOLS): { mult, kind } dengan kind 'triple' | 'mixed' | 'pair' | null */
function evaluate(reels) {
  const [a, b, c] = reels;
  if (a === b && b === c) return { mult: TRIPLE[a], kind: 'triple' };
  if (reels.every((x) => BARS.includes(x))) return { mult: MIXED_BAR, kind: 'mixed' };
  if (a === b) return { mult: PAIR[a], kind: 'pair' };
  return { mult: 0, kind: null };
}
const multOf = (reels) => evaluate(reels).mult;

function spin(bet) {
  const reels = [pick(), pick(), pick()];
  const { mult, kind } = evaluate(reels);
  return { reels, mult, kind, win: Math.floor(bet * mult) };
}

/** RTP persis dari semua kombinasi (untuk tes dan panel admin) */
function rtp() {
  let sum = 0;
  const n = SYMBOLS.length;
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) for (let c = 0; c < n; c++) sum += ((WEIGHTS[a] * WEIGHTS[b] * WEIGHTS[c]) / TOTAL ** 3) * multOf([a, b, c]);
  return sum;
}

module.exports = { SYMBOLS, WEIGHTS, TRIPLE, PAIR, MIXED_BAR, evaluate, spin, multOf, rtp };
