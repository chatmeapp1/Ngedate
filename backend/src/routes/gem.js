const express = require('express');
const gem = require('../services/gem');
const { wrap } = require('../lib/errors');

const router = express.Router();

router.get('/state', wrap(async (req, res) => {
  res.json(await gem.state(req.user.id));
}));

// Satu putaran: { bet: 500|10000|30000|50000, extra: true|false, liveId? }
router.post('/spin', wrap(async (req, res) => {
  const r = await gem.spin(req.user.id, Number(req.body.bet), !!req.body.extra, Number(req.body.liveId) || null);
  res.status(201).json(r);
}));

module.exports = router;
