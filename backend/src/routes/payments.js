const express = require('express');
const db = require('../db');
const payments = require('../services/payments');
const wallet = require('../services/wallet');
const realtime = require('../realtime');
const { notify } = require('../services/notifications');
const { wrap } = require('../lib/errors');

/** Webhook Midtrans (tanpa login; diamankan tanda tangan). Didaftarkan di dashboard Midtrans. */
const router = express.Router();

async function afterSettle(r) {
  if (r.credited) {
    realtime.emitTo(r.userId, 'wallet:update', await wallet.balances(db, r.userId));
    realtime.emitTo(r.userId, 'topup:paid', { coins: r.coins, bonus: r.bonus });
    if (r.promo) await notify(r.userId, 'topup', 'Promo aktif', `Pembayaran promo 3 hari diterima. ${r.coins.toLocaleString('id-ID')} koin hari pertama sudah masuk. Login lagi besok dan klaim koin hari berikutnya di menu Top up.`);
    else await notify(r.userId, 'topup', 'Top up berhasil', `${r.coins.toLocaleString('id-ID')} koin sudah ditambahkan ke saldo kamu.` + (r.bonus > 0 ? ` Plus bonus top up pertama ${r.bonus.toLocaleString('id-ID')} koin!` : ''));
    if (r.referralPaid) {
      realtime.emitTo(r.referralPaid.referrerId, 'wallet:update', await wallet.balances(db, r.referralPaid.referrerId));
      await notify(r.referralPaid.referrerId, 'topup', 'Hadiah undangan', `Temanmu top up pertama! ${r.referralPaid.coins.toLocaleString('id-ID')} koin hadiah sudah masuk ke saldo kamu.`);
    }
  }
}

router.post('/midtrans', wrap(async (req, res) => {
  await afterSettle(await payments.handleNotification(req.body || {}));
  res.json({ ok: true });
}));

// Webhook DOKU (Notification URL di dashboard DOKU: https://api.amoralive.net/api/payments/doku)
router.post('/doku', wrap(async (req, res) => {
  await afterSettle(await payments.handleDokuNotification(req.headers, req.rawBody, req.baseUrl + req.path));
  res.json({ ok: true });
}));

module.exports = router;
module.exports.afterSettle = afterSettle;
