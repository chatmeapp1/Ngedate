const express = require('express');
const slots = require('../services/slots');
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
  res.json(await slots.state(req.user.id));
}));

// Satu putaran: { bet: 100|500|1000|10000|30000|50000, liveId? }
router.post('/spin', wrap(async (req, res) => {
  res.status(201).json(await slots.spin(req.user.id, Number(req.body.bet), Number(req.body.liveId) || null));
}));

module.exports = router;
