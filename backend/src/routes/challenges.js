const express = require('express');
const db = require('../db');
const v = require('../lib/validate');
const { containsContact } = require('../lib/contactFilter');
const { wrap, badRequest, notFound } = require('../lib/errors');

/** Daftar gift tantangan host (gift + teks). Dipasang di /api/host/challenges, khusus host. */
const router = express.Router();
const MAX_ITEMS = 10;

const SELECT = `SELECT c.id, c.gift_id, c.text, g.name, g.icon, g.image_url, g.price
                FROM host_challenges c JOIN gifts g ON g.id = c.gift_id WHERE c.host_id = $1 AND g.active ORDER BY c.id`;
const map = (r) => ({ id: Number(r.id), giftId: Number(r.gift_id), text: r.text, name: r.name, icon: r.icon, imageUrl: r.image_url, price: Number(r.price) });

/** Daftar tantangan milik host (dipakai juga untuk detail live penonton). */
async function listFor(hostId, client = db) {
  const { rows } = await client.query(SELECT, [hostId]);
  return rows.map(map);
}

router.get('/', wrap(async (req, res) => {
  res.json({ items: await listFor(req.user.id), max: MAX_ITEMS });
}));

// Tambah atau ubah teks tantangan untuk satu gift
router.put('/:giftId', wrap(async (req, res) => {
  const giftId = v.id(req.params.giftId, 'giftId');
  const text = String((req.body && req.body.text) || '').trim().slice(0, 60);
  if (!text) throw badRequest('Teks tantangan wajib diisi');
  if (containsContact(text)) throw badRequest('Teks tidak boleh memuat nomor kontak atau tautan');
  const g = await db.query(`SELECT id, jackpot FROM gifts WHERE id = $1 AND active`, [giftId]);
  if (!g.rows.length) throw notFound('Gift tidak ditemukan');
  if (g.rows[0].jackpot) throw badRequest('Gift Lucky tidak bisa dijadikan tantangan');
  const existing = await db.query(`SELECT 1 FROM host_challenges WHERE host_id = $1 AND gift_id = $2`, [req.user.id, giftId]);
  if (!existing.rows.length) {
    const n = await db.query(`SELECT COUNT(*)::int AS n FROM host_challenges WHERE host_id = $1`, [req.user.id]);
    if (n.rows[0].n >= MAX_ITEMS) throw badRequest(`Maksimal ${MAX_ITEMS} gift tantangan`);
  }
  await db.query(
    `INSERT INTO host_challenges (host_id, gift_id, text) VALUES ($1, $2, $3)
     ON CONFLICT (host_id, gift_id) DO UPDATE SET text = EXCLUDED.text, updated_at = now()`,
    [req.user.id, giftId, text]
  );
  res.json({ items: await listFor(req.user.id), max: MAX_ITEMS });
}));

router.delete('/:giftId', wrap(async (req, res) => {
  const giftId = v.id(req.params.giftId, 'giftId');
  await db.query(`DELETE FROM host_challenges WHERE host_id = $1 AND gift_id = $2`, [req.user.id, giftId]);
  res.json({ items: await listFor(req.user.id), max: MAX_ITEMS });
}));

module.exports = router;
module.exports.listFor = listFor;
