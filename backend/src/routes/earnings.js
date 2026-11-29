const express = require('express');
const earnings = require('../services/earnings');
const { wrap } = require('../lib/errors');

const router = express.Router();

router.get('/', wrap(async (req, res) => {
  res.json(await earnings.summary(req.user.id));
}));

module.exports = router;
