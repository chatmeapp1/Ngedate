const express = require('express');
const { wrap } = require('../lib/errors');
const jackpot = require('../services/jackpot');

const router = express.Router();

router.get('/', wrap(async (req, res) => {
  res.json(await jackpot.config(req.user.id));
}));

module.exports = router;
