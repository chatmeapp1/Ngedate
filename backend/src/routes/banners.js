const express = require('express');
const banners = require('../services/banners');
const { wrap } = require('../lib/errors');

const router = express.Router();

// Banner beranda yang aktif, urut sesuai pengaturan admin
router.get('/', wrap(async (req, res) => {
  const base = (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  res.json(await banners.listActive(base));
}));

module.exports = router;
