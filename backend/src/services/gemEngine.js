const crypto = require('crypto');

/**
 * Mesin game "Lucky Gem": slot 3 gulungan x 3 baris + 1 Roda Khusus (pengali), 5 garis pembayaran, kiri ke kanan.
 * Murni fungsi (tanpa database) supaya mudah diuji dan dihitung RTP-nya lewat simulasi (scripts/gem-rtp.js).
 */
const SYMBOLS = ['wild', 'red', 'blue', 'green', 'A', 'K', 'Q', 'J'];
// Pembayaran 3 simbol sama di satu garis, kelipatan taruhan (tabel pembayaran di aturan game)
const PAY = { wild: 5, red: 4, blue: 3, green: 2.4, A: 2, K: 1.6, Q: 1, J: 0.4 };
// Garis pembayaran: baris (0 atas, 1 tengah, 2 bawah) untuk tiap gulungan
const LINES = [
  [1, 1, 1],
  [0, 0, 0],
  [2, 2, 2],
  [0, 1, 2],
  [2, 1, 0],
];
const SPECIAL_MULTS = [1, 2, 3, 5, 10, 15];
const WHEEL_PRIZES = [1, 3, 5, 8, 10, 15, 20, 30, 50, 100, 200, 1000];
const SUPER_MULTS = [1, 2, 3, 5, 10, 15];
const EXTRA_COST = 1.5; // taruhan ekstra: bayar tambahan 50%

// Bobot disetel agar RTP sekitar 95% (normal dan ekstra); cek ulang dengan: node scripts/gem-rtp.js
const CFG = {
  symbolWeights: { wild: 3.057, red: 6.367, blue: 9.976, green: 11, A: 14, K: 17, Q: 20, J: 21 },
  // Roda Khusus (gulungan ke-4): bobot pengali (1x 2x 3x 5x 10x 15x) dan lambang WHEEL
  special: { mult: [36.468, 24.289, 15.487, 7.124, 4.642, 1.961], wheel: 4.11 },
  // Taruhan ekstra: tanpa 1x, pengali tinggi lebih sering
  specialExtra: { mult: [0, 29.687, 22.846, 18.647, 6.542, 3.925], wheel: 2.27 },
  wheelPrize: [30, 25, 18, 10, 7, 4, 2.6, 1.6, 0.7, 0.25, 0.08, 0.005],
  superMult: [52.197, 28.85, 15.605, 6.538, 2.348, 0.617],
  scale: 1, // pengali hadiah garis (penyetel RTP)
};

function rand() {
  return crypto.randomInt(0, 2 ** 31) / 2 ** 31;
}
function pick(weights, r = rand()) {
  const sum = weights.reduce((a, b) => a + b, 0);
  let x = r * sum;
  for (let i = 0; i < weights.length; i++) {
    x -= weights[i];
    if (x < 0) return i;
  }
  return weights.length - 1;
}

/** Hitung garis menang pada grid[kolom][baris]; sum = jumlah pengali (kelipatan taruhan) semua garis. */
function evalLines(grid, scale = 1) {
  const lines = [];
  let sum = 0;
  LINES.forEach((rows, li) => {
    const syms = rows.map((r, c) => grid[c][r]);
    const base = syms.find((s) => s !== 'wild') || 'wild';
    if (syms.every((s) => s === base || s === 'wild')) {
      const pay = PAY[base] * scale;
      lines.push({ line: li + 1, symbol: base, pay });
      sum += pay;
    }
  });
  return { lines, sum };
}

/**
 * Satu putaran. bet = taruhan dasar (koin). extra = taruhan ekstra (biaya 1,5x, tanpa pengali 1x, Roda Super).
 * Hasil: grid[kolom][baris], strip = 3 sel Roda Khusus (tengah = yang aktif), lines yang menang, wheel bila terpicu, total win (koin, dibulatkan ke bawah).
 */
function spin(bet, extra = false, cfg = CFG, rng = rand) {
  const wts = SYMBOLS.map((s) => cfg.symbolWeights[s]);
  const grid = [0, 1, 2].map(() => [0, 1, 2].map(() => SYMBOLS[pick(wts, rng())]));
  const sp = extra ? cfg.specialExtra : cfg.special;
  const spw = [...sp.mult, sp.wheel];
  const strip = [0, 1, 2].map(() => pick(spw, rng())); // indeks: 0..5 pengali, 6 = WHEEL
  const centerIdx = strip[1];
  const isWheel = centerIdx === SPECIAL_MULTS.length;
  const mult = isWheel ? 1 : SPECIAL_MULTS[centerIdx];

  const { lines, sum: lineSum } = evalLines(grid, cfg.scale);
  let win = lineSum * mult;
  let wheel = null;
  if (isWheel) {
    const prize = WHEEL_PRIZES[pick(cfg.wheelPrize, rng())];
    const sm = extra ? SUPER_MULTS[pick(cfg.superMult, rng())] : 1;
    wheel = { prize, superMult: sm, super: !!extra };
    win += prize * sm;
  }
  return { grid, strip: strip.map((i) => (i === SPECIAL_MULTS.length ? 'wheel' : SPECIAL_MULTS[i])), mult, lines, wheel, winMult: win, win: Math.floor(win * bet), cost: extra ? Math.round(bet * EXTRA_COST) : bet };
}

module.exports = { evalLines, SYMBOLS, PAY, LINES, SPECIAL_MULTS, WHEEL_PRIZES, SUPER_MULTS, EXTRA_COST, CFG, spin };
