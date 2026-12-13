const express = require('express');
const db = require('../db');
const seller = require('../services/seller');
const wallet = require('../services/wallet');
const realtime = require('../realtime');
const { notify } = require('../services/notifications');
const { wrap } = require('../lib/errors');

/** Menu TF Coin untuk akun seller. Dipasang di /api/seller (wajib login). */
const router = express.Router();

router.get('/stock', wrap(async (req, res) => {
  res.json(await seller.stockOf(req.user.id));
}));

router.get('/lookup/:userId', wrap(async (req, res) => {
  res.json(await seller.lookup(req.user.id, req.params.userId));
}));

router.post('/transfer', wrap(async (req, res) => {
  const r = await seller.transfer(req.user.id, req.body && req.body.userId, req.body && req.body.amount);
  realtime.emitTo(r.to.id, 'wallet:update', await wallet.balances(db, r.to.id));
  await notify(r.to.id, 'topup', 'Koin masuk', `${r.amount.toLocaleString('id-ID')} koin dari seller sudah ditambahkan ke saldo kamu.`).catch(() => {});
  res.status(201).json(r);
}));

router.get('/history', wrap(async (req, res) => {
  res.json(await seller.history(req.user.id));
}));

module.exports = router;
