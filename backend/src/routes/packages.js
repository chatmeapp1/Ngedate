const express = require('express');
const db = require('../db');
const { getSettings } = require('../services/settings');
const { wrap } = require('../lib/errors');
const membership = require('../services/membership');

const payments = require('../services/payments');
const v = require('../lib/validate');

const router = express.Router();

/**
 * Daftar paket koin untuk layar Top up.
 * Mata uang mengikuti negara di profil: Indonesia -> Rupiah, negara lain -> USD.
 */
router.get('/', wrap(async (req, res) => {
  const [{ rows: pk }, { rows: me }, settings] = await Promise.all([
    db.query(`SELECT id, coins, price_idr, price_usd_cents, badge FROM coin_packages WHERE active ORDER BY sort_order, coins`),
    db.query(`SELECT country_code FROM users WHERE id = $1`, [req.user.id]),
    getSettings(),
  ]);
  const isId = String((me[0] && me[0].country_code) || '').trim().toUpperCase() === 'ID';
  // Versi Google Play: top up hanya lewat Google Play Billing (tanpa WhatsApp, DOKU/Midtrans, promo)
  const play = require('../middleware/playStore').isPlay(req);
  res.json({
    currency: isId ? 'IDR' : 'USD',
    contact: play ? null : settings.topup_contact || null,
    pay: play ? false : payments.enabled(settings), // true = bayar otomatis lewat Midtrans tersedia
    note: settings.topup_note || '',
    // bonus top up pertama untuk pengguna ini (eligible = belum pernah top up)
    firstBonus: {
      percent: Number(settings.first_topup_bonus_percent) || 0,
      max: Number(settings.first_topup_bonus_max) || 0,
      eligible: (Number(settings.first_topup_bonus_percent) || 0) > 0 && (await membership.firstTopupEligible(db, req.user.id)),
    },
    promo: play ? null : await payments.promoFor(db, req.user.id),
    // versi Play: true = pembelian lewat Google Play Billing sudah aktif di server
    ...(play ? { playBilling: require('../services/googlePlay').configured() } : {}),
    packages: pk.map((r) => ({
      id: r.id,
      coins: Number(r.coins),
      priceIdr: Number(r.price_idr),
      priceUsdCents: r.price_usd_cents,
      badge: r.badge,
      productId: payments.playProductId(r.coins), // ID produk Google Play
    })),
  });
}));

// Promo 3 hari: beli (pesanan Midtrans) dan klaim koin per hari
router.post('/promo/:id/order', wrap(async (req, res) => {
  res.status(201).json(await payments.createOrder(req.user.id, v.id(req.params.id), req.body && req.body.method ? String(req.body.method) : 'all', true));
}));

router.post('/promo/claim/:day', wrap(async (req, res) => {
  const r = await payments.claimPromoDay(req.user.id, Number(req.params.day));
  const b = await require('../services/wallet').balances(db, req.user.id);
  if (b) require('../realtime').emitTo(req.user.id, 'wallet:update', b);
  res.json({ ...r, promo: await payments.promoFor(db, req.user.id) });
}));

// Versi Play Store: app mengirim token pembelian Google Play, server memeriksanya ke Google lalu menambah koin
router.post('/play/verify', wrap(async (req, res) => {
  const b = req.body || {};
  const r = await payments.verifyPlayPurchase(req.user.id, b.productId, b.purchaseToken);
  if (r.credited) await require('./payments').afterSettle(r);
  const bal = await require('../services/wallet').balances(db, req.user.id);
  res.json({ ok: !r.pending, pending: !!r.pending, credited: !!r.credited, coins: r.coins || 0, bonus: r.bonus || 0, balance: bal });
}));

// Buat pesanan pembayaran Midtrans untuk sebuah paket; app membuka redirectUrl
router.post('/:id/order', wrap(async (req, res) => {
  res.status(201).json(await payments.createOrder(req.user.id, v.id(req.params.id), req.body && req.body.method ? String(req.body.method) : 'all'));
}));

router.get('/orders/:orderId', wrap(async (req, res) => {
  res.json(await payments.orderStatus(req.user.id, String(req.params.orderId).slice(0, 80)));
}));

module.exports = router;
