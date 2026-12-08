const express = require('express');
const db = require('../db');
const v = require('../lib/validate');
const { wrap, badRequest } = require('../lib/errors');

const router = express.Router();
const CATEGORIES = ['payment', 'video', 'account', 'report', 'bug', 'suggestion', 'other'];

const map = (r) => ({
  id: Number(r.id),
  category: r.category,
  message: r.message,
  status: r.status,
  reply: r.reply,
  repliedAt: r.replied_at,
  unread: r.status === 'replied' && !r.user_seen,
  createdAt: r.created_at,
});

// Daftar umpan balik milikku
router.get('/', wrap(async (req, res) => {
  const { rows } = await db.query(`SELECT * FROM feedback WHERE user_id = $1 ORDER BY id DESC LIMIT 50`, [req.user.id]);
  res.json(rows.map(map));
}));

// Jumlah balasan yang belum dibaca (untuk titik merah di menu)
router.get('/unread', wrap(async (req, res) => {
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS n FROM feedback WHERE user_id = $1 AND status = 'replied' AND NOT user_seen`, [req.user.id]);
  res.json({ unread: rows[0].n });
}));

// Tandai semua balasan sudah dibaca
router.post('/seen', wrap(async (req, res) => {
  await db.query(`UPDATE feedback SET user_seen = true WHERE user_id = $1 AND NOT user_seen`, [req.user.id]);
  res.json({ ok: true });
}));

router.post('/', wrap(async (req, res) => {
  const message = v.str(req.body.message, 'Pesan', { min: 5, max: 1000 });
  const category = req.body.category === undefined ? 'other' : req.body.category;
  if (!CATEGORIES.includes(category)) throw badRequest('Kategori tidak valid');
  const { rows: recent } = await db.query(
    `SELECT COUNT(*)::int AS n FROM feedback WHERE user_id = $1 AND created_at > now() - interval '24 hours'`, [req.user.id]);
  if (recent[0].n >= 5) throw badRequest('Terlalu banyak umpan balik hari ini. Coba lagi besok.');
  const { rows } = await db.query(
    `INSERT INTO feedback (user_id, category, message) VALUES ($1, $2, $3) RETURNING *`, [req.user.id, category, message]);
  res.status(201).json(map(rows[0]));
}));

module.exports = router;
