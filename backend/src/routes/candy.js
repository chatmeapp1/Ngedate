const express = require('express');
const candy = require('../services/candy');
const { wrap } = require('../lib/errors');

const router = express.Router();

router.get('/state', wrap(async (req, res) => {
  res.json(await candy.state(req.user.id));
}));

// Satu ronde: { bet: 100|500|1000|10000|30000|50000, extra?: bool, buy?: bool, liveId? }
router.post('/spin', wrap(async (req, res) => {
  res.status(201).json(await candy.spin(req.user.id, Number(req.body.bet), { extra: req.body.extra === true, buy: req.body.buy === true }, Number(req.body.liveId) || null));
}));

module.exports = router;
