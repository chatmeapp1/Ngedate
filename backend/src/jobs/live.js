const live = require('../services/live');
const config = require('../config');
const liveSnap = require('../services/liveSnap');

/** Menyelaraskan status siaran dengan media server tiap beberapa detik. */
function startLiveJob(intervalMs = 3000) {
  if (config.liveProvider === 'mediamtx' && !config.liveMediaApi) return null;
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await live.syncOnce();
      await live.enforceLimits();
      await require('../services/pk').tick();
    } catch (e) {
      console.error('[live]', e.message);
    } finally {
      running = false;
    }
  }, intervalMs);
  timer.unref();
  return timer;
}

/** Bersihkan foto bukti siaran yang kedaluwarsa (tiap jam). */
function startSnapshotCleanup() {
  const t = setInterval(() => liveSnap.cleanup().catch((e) => console.error('[snap]', e.message)), 60 * 60 * 1000);
  t.unref();
  return t;
}

module.exports = { startLiveJob, startSnapshotCleanup };
