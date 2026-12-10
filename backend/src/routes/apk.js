const express = require('express');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const apk = require('../services/apk');
const { wrap, badRequest, unauthorized, notFound } = require('../lib/errors');

/**
 * Unduhan APK (publik) dan unggahan otomatis dari GitHub Actions (token deploy).
 * Unggahan dari panel admin ada di routes/admin.js (login admin).
 */
const publicRouter = express.Router();
const deployRouter = express.Router();

function tokenOk(header) {
  const want = process.env.APK_DEPLOY_TOKEN || '';
  if (want.length < 24) return false; // dimatikan bila token tidak diatur / terlalu pendek
  const got = String(header || '').replace(/^Bearer /, '');
  const a = crypto.createHash('sha256').update(got).digest();
  const b = crypto.createHash('sha256').update(want).digest();
  return crypto.timingSafeEqual(a, b);
}

/** Terima badan mentah sebagai APK baru; dipakai juga oleh panel admin. */
async function receive(req, res, source) {
  const len = Number(req.headers['content-length'] || 0);
  if (len && len > apk.MAX_BYTES) throw badRequest('APK terlalu besar (maks 300 MB)', 'FILE_TOO_LARGE');
  try {
    const meta = await apk.saveStream(req, { source, version: req.headers['x-apk-version'] });
    res.status(201).json({ ok: true, apk: meta });
  } catch (e) {
    if (e.code === 'TOO_LARGE') throw badRequest('APK terlalu besar (maks 300 MB)', 'FILE_TOO_LARGE');
    if (e.code === 'BAD_FILE') throw badRequest('Berkas bukan APK yang valid', 'BAD_FILE');
    throw e;
  }
}

publicRouter.get('/amora.apk', (req, res, next) => {
  if (!apk.info()) return next(notFound('APK belum tersedia'));
  res.set({
    'Content-Type': 'application/vnd.android.package-archive',
    'Content-Disposition': 'attachment; filename="amora.apk"',
    'Cache-Control': 'no-cache',
  });
  res.sendFile(apk.filePath(), (err) => err && !res.headersSent && next(err));
});

// Info publik (versi, ukuran, tanggal) untuk halaman unduh
publicRouter.get('/api/apk', (req, res) => {
  const m = apk.info();
  res.json({ available: !!m, ...(m ? { size: m.size, uploadedAt: m.uploadedAt, version: m.version } : {}) });
});

deployRouter.post(
  '/',
  rateLimit({ windowMs: 60 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false }),
  wrap(async (req, res) => {
    if (!tokenOk(req.headers.authorization)) throw unauthorized('Token deploy tidak valid');
    await receive(req, res, 'ci');
  })
);

module.exports = { publicRouter, deployRouter, receive };
