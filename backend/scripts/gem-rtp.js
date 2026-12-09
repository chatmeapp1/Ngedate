#!/usr/bin/env node
/** Simulasi RTP game Lucky Gem.  node scripts/gem-rtp.js [jumlahPutaran] [batasKemenanganKoin] */
const { spin, EXTRA_COST } = require('../src/services/gemEngine');
const N = Number(process.argv[2]) || 2_000_000;
const CAP = Number(process.argv[3]) || 5_000_000;
for (const bet of [500, 10000, 30000, 50000]) {
  for (const extra of [false, true]) {
    let win = 0, hit = 0, wheel = 0, big = 0, max = 0;
    const cost = extra ? Math.round(bet * EXTRA_COST) : bet;
    for (let i = 0; i < N; i++) {
      const r = spin(bet, extra);
      const w = Math.min(r.win, CAP);
      win += w; if (w > 0) hit++; if (r.wheel) wheel++; if (w >= cost * 50) big++; if (w > max) max = w;
    }
    console.log(`bet ${bet}${extra ? ' EKSTRA' : '       '} RTP ${(win / (N * cost) * 100).toFixed(2)}%  hit ${(hit / N * 100).toFixed(1)}%  roda ${(wheel / N * 100).toFixed(2)}%  >=50x ${(big / N * 100).toFixed(3)}%  maks ${max}`);
  }
}
