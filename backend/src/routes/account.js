const express = require('express');
const rateLimit = require('express-rate-limit');
const account = require('../services/account');
const realtime = require('../realtime');
const { wrap } = require('../lib/errors');
const { pushBalances } = require('./conversations');

const router = express.Router();

// Batasi percobaan (mis. menebak password lama)
router.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 40, standardHeaders: true, legacyHeaders: false }));

// Tautkan akun Google ke akun yang sedang login (agar bisa masuk lagi lewat Google)
router.post('/google/link', wrap(async (req, res) => {
  const google = require('../services/googleAuth');
  const db = require('../db');
  const v = require('../lib/validate');
  const { conflict } = require('../lib/errors');
  const idToken = v.str((req.body || {}).idToken, 'Token Google', { min: 20, max: 4000 });
  const g = await google.verifyIdToken(idToken);
  try {
    const { rowCount } = await db.query(
      `UPDATE users SET google_sub = $2, google_email = $3 WHERE id = $1 AND (google_sub IS NULL OR google_sub = $2)`,
      [req.user.id, g.sub, g.email]
    );
    if (!rowCount) throw conflict('Akun ini sudah tertaut ke akun Google lain', 'GOOGLE_ALREADY_LINKED');
  } catch (e) {
    if (e.code === '23505') throw conflict('Akun Google ini sudah dipakai akun Amora lain', 'GOOGLE_IN_USE');
    throw e;
  }
  res.json({ ok: true, email: g.email });
}));

router.post('/password', wrap(async (req, res) => {
  const session = await account.changePassword(req.user.id, req.body || {});
  res.json({ ok: true, ...session });
}));

// Kode pemulihan baru (wajib password). Kode ditampilkan sekali saja.
router.post('/recovery-code', wrap(async (req, res) => {
  res.json(await account.regenerateRecovery(req.user.id, req.body || {}));
}));

router.post('/logout-all', wrap(async (req, res) => {
  await account.logoutAll(req.user.id);
  res.json({ ok: true });
}));

router.post('/delete', wrap(async (req, res) => {
  const { refunds } = await account.deleteAccount(req.user.id, req.body || {});
  realtime.disconnectUser(req.user.id);
  // Pihak lain yang koinnya ikut dikembalikan diberi tahu
  for (const r of refunds.filter((x) => x.userId !== req.user.id)) {
    realtime.emitTo(r.userId, 'chat:refunded', { conversationId: r.conversationId, amount: r.amount, messageIds: r.messageIds });
    await pushBalances([r.userId]);
  }
  res.json({ ok: true });
}));

module.exports = router;
