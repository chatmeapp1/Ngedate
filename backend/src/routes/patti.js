const express = require('express');
const patti = require('../services/patti');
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
  res.json(await patti.state(req.user.id));
}));

// Pasang taruhan: { slot: 0-2 (hijau, biru, merah), amount: salah satu chip }
router.post('/bet', wrap(async (req, res) => {
  const r = await patti.bet(req.user.id, Number(req.body.slot), Number(req.body.amount), Number(req.body.liveId) || null);
  res.status(201).json(r);
}));

module.exports = router;
