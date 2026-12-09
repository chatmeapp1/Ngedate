const express = require('express');
const slots = require('../services/slots');
const { wrap } = require('../lib/errors');

const router = express.Router();

router.get('/state', wrap(async (req, res) => {
  res.json(await slots.state(req.user.id));
}));

// Satu putaran: { bet: 100|500|1000|10000|30000|50000, liveId? }
router.post('/spin', wrap(async (req, res) => {
  res.status(201).json(await slots.spin(req.user.id, Number(req.body.bet), Number(req.body.liveId) || null));
}));

module.exports = router;
