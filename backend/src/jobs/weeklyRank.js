const weeklyRank = require('../services/weeklyRank');

const EVERY_MS = 5 * 60 * 1000;

/** Tiap 5 menit memastikan hadiah peringkat minggu lalu sudah dibagikan (idempoten; hanya bekerja sekali per minggu). */
function startWeeklyRankJob() {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const r = await weeklyRank.runLastWeek();
      if (r.senders || r.hosts) console.log(`[peringkat mingguan] minggu ${r.weekStart}: ${r.senders || 0} pengirim, ${r.hosts || 0} host mendapat hadiah`);
    } catch (e) {
      console.error('[peringkat mingguan]', e.message);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(run, EVERY_MS);
  timer.unref();
  setTimeout(run, 20_000).unref();
  return timer;
}

module.exports = { startWeeklyRankJob };
