const express = require('express');
const lucky = require('../services/lucky');
const { wrap } = require('../lib/errors');

const router = express.Router();

// Harga kotak, sisa bukaan hari ini, dan daftar gift beserta peluangnya
router.get('/', wrap(async (req, res) => {
  res.json(await lucky.config(req.user.id));
}));

module.exports = router;
