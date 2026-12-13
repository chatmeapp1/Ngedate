const express = require('express');
const candy = require('../services/candy');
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
  res.json(await candy.state(req.user.id));
}));

// Satu ronde: { bet: 100|500|1000|10000|30000|50000, extra?: bool, buy?: bool, liveId? }
router.post('/spin', wrap(async (req, res) => {
  res.status(201).json(await candy.spin(req.user.id, Number(req.body.bet), { extra: req.body.extra === true, buy: req.body.buy === true }, Number(req.body.liveId) || null));
}));

module.exports = router;
