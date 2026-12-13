const crypto = require('crypto');

/**
 * Mesin game "Sweet Candy": papan 5 kolom x 4 baris, menang "cara menang" dari kiri ke kanan
 * (simbol sama pada kolom-kolom berurutan mulai kolom 1, minimal 3 kolom; hadiah = bayar x jumlah cara).
 *  - simbol yang menang dihapus, simbol di atasnya jatuh, simbol baru mengisi (kombo / cascade)
 *  - pengali kombo: babak 1 = x1, babak 2 = x2, babak 3 = x3, babak 4 dst = x5
 *  - ICE dihapus: pengali +1. Simbol emas dihapus: pengali +2 (tambahan terkumpul sepanjang satu putaran)
 *  - ICE / emas yang dihapus berubah jadi WILD di tempatnya; kadang WILD Besar mengganti 1-4 simbol kolom 2-5
 *  - 3+ SCATTER = 10 putaran gratis (pengali kombo digandakan), 3+ SCATTER di dalamnya = +5 putaran
 *  - Taruhan Ekstra (biaya x1,5): simbol emas muncul di kolom 2-4. Beli Fitur: langsung masuk putaran gratis.
 * Semua hasil diundi di server; angka-angka di PARAMS dikalibrasi lewat simulasi (RTP sekitar 95%).
 */
const COLS = 5;
const ROWS = 4;
const SYMBOLS = ['strawberry', 'grapes', 'pear', 'pinkpear', 'pentagon', 'ice', 'blob', 'heart', 'scatter', 'wild'];
const REG = 8; // simbol biasa 0..7 (5 = ICE)
const ICE = 5;
const SCATTER = 8;
const WILD = 9;
const GOLD = 20; // sel emas = GOLD + simbol (0..7)
const FREE_SPINS = 10;
const RETRIGGER_SPINS = 5;
const MAX_FREE_SPINS = 60;
const LADDER = [1, 2, 3, 5];
const MAX_ZONK = 7; // paling banyak 7 putaran kosong berturut-turut; putaran ke-8 pasti menang

const PARAMS = {
  weights: [6, 8, 10, 11, 12, 5, 13, 14], // simbol 0..7 (5 = ICE)
  scatterW: 1.5,
  // Bayaran (x taruhan per cara menang) untuk 3 / 4 / 5 kolom. 3x dari tabel lama: menang lebih jarang tapi lebih besar.
  pay: [
    [0.15, 0.4, 1], // stroberi
    [0.1, 0.25, 0.6], // anggur
    [0.072, 0.174, 0.4], // pir hijau
    [0.05, 0.125, 0.3], // pir merah muda
    [0.04, 0.1, 0.25], // segi lima hijau
    [0.04, 0.1, 0.25], // ice (biru)
    [0.025, 0.06, 0.15], // blob merah muda
    [0.02, 0.05, 0.125], // hati
  ],


  // Peluang putaran 'terbuka' (boleh menang). Selain itu papan diundi ulang sampai tanpa kemenangan: kemenangan jarang tapi besar.
  // Dikalibrasi bersama jaminan menang setelah MAX_ZONK kosong: menang sekitar 1 dari 5-6 putaran, RTP sekitar 95%
  gate: 0.19,
  gateFree: 0.32,
  goldP: 0.022, // peluang sel kolom 2-4 jadi emas (mode Taruhan Ekstra)
  bigWildP: 0.3,
  buyX: [19, 29], // harga Beli Fitur (x taruhan): biasa, Taruhan Ekstra
  // Beli Fitur: putaran gratis selalu 'terbuka' (gateBuy), lalu hasil = bonus tetap (buyBonus x harga) + kemenangan x buyScale.
  // Hasilnya dekat dengan harga beli (umumnya 0,5-1,5x harga), jarang sekali hanya beberapa koin.
  gateBuy: 1,
  buyBonus: 0.5,
  buyScale: [0.164, 0.162],
  firstBuyX: 2, // Beli Fitur pertama tiap pemain: minimal 2x harga
};

let rand = (n) => crypto.randomInt(0, n);
function setRng(fn) {
  rand = fn || ((n) => crypto.randomInt(0, n));
}
const chance = (p) => rand(1000000) < p * 1000000;
const base = (x) => (x >= GOLD ? x - GOLD : x);

function drawSym(allowScatter) {
  const w = PARAMS.weights;
  let total = 0;
  for (const x of w) total += x;
  const sw = allowScatter ? PARAMS.scatterW : 0;
  let r = (rand(1000000) / 1000000) * (total + sw);
  for (let i = 0; i < w.length; i++) {
    if (r < w[i]) return i;
    r -= w[i];
  }
  return allowScatter ? SCATTER : w.length - 1;
}

function drawCell(c, extra, allowScatter) {
  const s = drawSym(allowScatter);
  if (extra && c >= 1 && c <= 3 && s < REG && chance(PARAMS.goldP)) return GOLD + s;
  return s;
}

function genGrid(extra) {
  const grid = [];
  for (let c = 0; c < COLS; c++) {
    const col = [];
    for (let r = 0; r < ROWS; r++) col.push(drawCell(c, extra, true));
    grid.push(col);
  }
  return grid;
}

const countScatter = (grid) => grid.reduce((a, col) => a + col.filter((x) => x === SCATTER).length, 0);

function forceScatters(grid, n) {
  while (countScatter(grid) < n) {
    const c = rand(COLS);
    const r = rand(ROWS);
    if (grid[c][r] !== SCATTER) grid[c][r] = SCATTER;
  }
}

/** Cari semua kemenangan: [{ sym, len, ways, pay }] dan sel yang dihapus */
function evalWays(grid) {
  const wins = [];
  const del = new Set();
  for (let s = 0; s < REG; s++) {
    let len = 0;
    let ways = 1;
    let real = 0;
    for (let c = 0; c < COLS; c++) {
      let cnt = 0;
      for (let r = 0; r < ROWS; r++) {
        const b = base(grid[c][r]);
        if (b === s) {
          cnt++;
          real++;
        } else if (b === WILD) cnt++;
      }
      if (!cnt) break;
      ways *= cnt;
      len++;
    }
    if (len >= 3 && real > 0) {
      wins.push({ sym: s, len, ways, pay: PARAMS.pay[s][len - 3] });
      for (let c = 0; c < len; c++) for (let r = 0; r < ROWS; r++) {
        const b = base(grid[c][r]);
        if (b === s || b === WILD) del.add(c * ROWS + r);
      }
    }
  }
  return { wins, del };
}

/** Satu putaran penuh (grid awal -> kombo sampai tidak ada kemenangan). mult = jumlah (kelipatan taruhan) */
function cascade(grid, extra, free) {
  const steps = [];
  let bonus = 0;
  let total = 0;
  let round = 0;
  for (;;) {
    const ev = evalWays(grid);
    if (!ev.wins.length) break;
    round++;
    let ice = 0;
    let gold = 0;
    const newWild = new Set();
    for (const k of ev.del) {
      const c = Math.floor(k / ROWS);
      const r = k % ROWS;
      const v = grid[c][r];
      if (v >= GOLD) {
        gold++;
        newWild.add(k);
      } else if (v === ICE) {
        ice++;
        newWild.add(k);
      }
    }
    bonus += ice + gold * 2;
    const mult = (LADDER[Math.min(round, LADDER.length) - 1] + bonus) * (free ? 2 : 1);
    const raw = ev.wins.reduce((a, w) => a + w.pay * w.ways, 0);
    const win = raw * mult;
    total += win;
    const step = { wins: ev.wins, remove: [...ev.del].map((k) => [Math.floor(k / ROWS), k % ROWS]), mult, win, wilds: [], big: [] };
    // hapus sel
    const next = grid.map((col) => col.slice());
    for (const k of ev.del) next[Math.floor(k / ROWS)][k % ROWS] = null;
    // WILD Besar: ganti 1-4 simbol kolom 2-5 yang tersisa
    if (newWild.size && chance(PARAMS.bigWildP)) {
      const cand = [];
      for (let c = 1; c < COLS; c++) for (let r = 0; r < ROWS; r++) {
        const v = next[c][r];
        if (v !== null && v !== SCATTER && v !== WILD) cand.push([c, r]);
      }
      const n = Math.min(cand.length, 1 + rand(4));
      for (let i = 0; i < n; i++) {
        const j = rand(cand.length);
        const [c, r] = cand.splice(j, 1)[0];
        next[c][r] = WILD;
        step.big.push([c, r]);
      }
    }
    // WILD kecil tetap di tempat; yang lain jatuh
    for (let c = 0; c < COLS; c++) {
      const fixed = new Set();
      for (let r = 0; r < ROWS; r++) if (newWild.has(c * ROWS + r)) fixed.add(r);
      const stack = [];
      for (let r = ROWS - 1; r >= 0; r--) if (next[c][r] !== null && !fixed.has(r)) stack.push(next[c][r]);
      const col = new Array(ROWS).fill(null);
      for (const r of fixed) {
        col[r] = WILD;
        step.wilds.push([c, r]);
      }
      let i = 0;
      for (let r = ROWS - 1; r >= 0; r--) {
        if (fixed.has(r)) continue;
        col[r] = i < stack.length ? stack[i++] : drawCell(c, extra, false);
      }
      next[c] = col;
    }
    step.grid = next;
    steps.push(step);
    grid = next;
  }
  return { steps, total };
}

function playSpin(extra, free, forceTrigger, forceWin = false, gate = null) {
  let grid = genGrid(extra);
  if (forceWin) {
    // Jaminan menang (setelah beberapa kali kosong): undi ulang sampai papan punya kemenangan
    for (let i = 0; i < 500 && !evalWays(grid).wins.length; i++) grid = genGrid(extra);
  } else if (!forceTrigger && !chance(gate != null ? gate : free ? PARAMS.gateFree : PARAMS.gate)) {
    for (let i = 0; i < 300 && evalWays(grid).wins.length; i++) grid = genGrid(extra);
  }
  if (forceTrigger) forceScatters(grid, 3);
  const scatters = countScatter(grid);
  const { steps, total } = cascade(grid, extra, free);
  return { grid, scatters, steps, mult: total };
}

function playFree(extra, gate = null) {
  const spins = [];
  let left = FREE_SPINS;
  let done = 0;
  let total = 0;
  while (left > 0 && done < MAX_FREE_SPINS) {
    left--;
    done++;
    const s = playSpin(extra, true, false, false, gate);
    s.retrigger = s.scatters >= 3 && done + left + RETRIGGER_SPINS <= MAX_FREE_SPINS + FREE_SPINS ? RETRIGGER_SPINS : 0;
    left += s.retrigger;
    total += s.mult;
    spins.push(s);
  }
  return { spins, mult: total };
}

/** Satu "ronde" bayar: putaran utama (+ putaran gratis jika 3+ scatter). mode: { extra, buy } */
function play({ extra = false, buy = false, forceWin = false, firstBuy = false } = {}) {
  const main = playSpin(extra, false, buy, forceWin && !buy);
  let free = null;
  let mult = main.mult;
  if (main.scatters >= 3) {
    free = playFree(extra, buy ? PARAMS.gateBuy : null);
    mult += free.mult;
  }
  let bonus = 0;
  if (buy) {
    // kecilkan semua kemenangan (langkah, putaran, total) lalu tambah bonus tetap
    const k = PARAMS.buyScale[extra ? 1 : 0];
    const scaleSpin = (sp) => {
      for (const st of sp.steps) st.win *= k;
      sp.mult *= k;
    };
    scaleSpin(main);
    if (free) {
      for (const sp of free.spins) scaleSpin(sp);
      free.mult *= k;
    }
    const price = PARAMS.buyX[extra ? 1 : 0];
    bonus = PARAMS.buyBonus * price;
    mult = mult * k + bonus;
    // Beli Fitur pertama kali: hasil minimal FIRST_BUY_X x harga
    if (firstBuy && mult < PARAMS.firstBuyX * price) {
      bonus += PARAMS.firstBuyX * price - mult;
      mult = PARAMS.firstBuyX * price;
    }
    // bonus dibagi rata ke tiap putaran gratis (tidak ada banner bonus terpisah)
    if (free) {
      for (const sp of free.spins) sp.bonus = bonus / free.spins.length;
      free.mult += bonus;
    }
  }
  return { main, free, mult, bonus };
}

/** Harga satu ronde (x taruhan) */
const costX = ({ extra = false, buy = false } = {}) => (buy ? PARAMS.buyX[extra ? 1 : 0] : extra ? 1.5 : 1);

module.exports = { MAX_ZONK, evalWays, cascade, genGrid, COLS, ROWS, SYMBOLS, REG, ICE, SCATTER, WILD, GOLD, FREE_SPINS, RETRIGGER_SPINS, LADDER, PARAMS, setRng, play, costX };
