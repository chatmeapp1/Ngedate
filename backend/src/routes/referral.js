const express = require('express');
const { wrap } = require('../lib/errors');
const referral = require('../services/referral');

const router = express.Router();

router.get('/', wrap(async (req, res) => {
  res.json(await referral.info(req.user.id));
}));

router.post('/redeem', wrap(async (req, res) => {
  res.json(await referral.redeem(req.user.id, req.body && req.body.code));
}));

module.exports = router;
