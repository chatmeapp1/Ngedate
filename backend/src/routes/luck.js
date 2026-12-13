const express = require('express');
const luck = require('../services/luck');
const { wrap } = require('../lib/errors');
const gameBonus = require('../services/gameBonus');

const router = express.Router();

// Bonus beruntung: diperiksa setelah taruhan/putaran berhasil dan (dibatasi) saat state diminta
router.use((req, res, next) => {
  res.on('finish', () => {
    if (res.statusCode >= 300 || !req.user) return;
    if (req.method === 'POST') gameBonus.poke(req.user.id, { force: true });
    else gameBonus.poke(req.user.id);
  });
  next();
});

// Keadaan ronde saat ini (diminta app tiap beberapa detik)
router.get('/state', wrap(async (req, res) => {
  res.json(await luck.state(req.user.id));
}));

// Pasang taruhan: { slot: 0-2 (plum, semangka, 77), amount: salah satu chip }
router.post('/bet', wrap(async (req, res) => {
  const r = await luck.bet(req.user.id, Number(req.body.slot), Number(req.body.amount), Number(req.body.liveId) || null);
  res.status(201).json(r);
}));

module.exports = router;
