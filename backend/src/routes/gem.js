const express = require('express');
const gem = require('../services/gem');
const { wrap } = require('../lib/errors');
const gameBonus = require('../services/gameBonus');

const router = express.Router();

// Bonus beruntung: diperiksa setelah taruhan/putaran berhasil dan (dibatasi) saat state diminta
router.use((req, res, next) => {
  res.on('finish', () => {
    if (res.statusCode >= 300 || !req.user) return;
    if (req.method === 'POST') gameBonus.poke(req.user.id, { force: true, notifyDelayMs: 4500 });
    else gameBonus.poke(req.user.id);
  });
  next();
});

router.get('/state', wrap(async (req, res) => {
  res.json(await gem.state(req.user.id));
}));

// Satu putaran: { bet: 500|10000|30000|50000, extra: true|false, liveId? }
router.post('/spin', wrap(async (req, res) => {
  const r = await gem.spin(req.user.id, Number(req.body.bet), !!req.body.extra, Number(req.body.liveId) || null);
  res.status(201).json(r);
}));

module.exports = router;
