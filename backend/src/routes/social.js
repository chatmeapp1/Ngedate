const express = require('express');
const db = require('../db');
const v = require('../lib/validate');
const { wrap, badRequest, notFound } = require('../lib/errors');

const router = express.Router();

async function target(id) {
  const { rows } = await db.query(`SELECT id, role FROM users WHERE id = $1 AND status = 'active'`, [id]);
  if (!rows.length) throw notFound('Pengguna tidak ditemukan');
  return rows[0];
}

async function counts(id) {
  const { rows } = await db.query(
    `SELECT (SELECT COUNT(*) FROM follows WHERE followee_id = $1)::int AS followers,
            (SELECT COUNT(*) FROM likes WHERE target_id = $1)::int AS likes`,
    [id]
  );
  return rows[0];
}

// Daftar host yang diikuti pengguna ini: yang sedang live tampil lebih dulu, lalu yang terbaru diikuti
router.get('/following', wrap(async (req, res) => {
  const { rows } = await db.query(
    `SELECT u.id, u.display_name, u.avatar_url, u.country_code, u.verified, f.created_at,
            (SELECT s.id FROM live_streams s WHERE s.host_id = u.id AND s.status = 'live' AND NOT (s.mystery_started_at IS NOT NULL AND s.mystery_revealed_at IS NULL) ORDER BY s.started_at DESC LIMIT 1) AS live_id
       FROM follows f JOIN users u ON u.id = f.followee_id
      WHERE f.follower_id = $1 AND u.status = 'active' AND u.role = 'host'
        AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = $1 AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = $1))
      ORDER BY (SELECT 1 FROM live_streams s WHERE s.host_id = u.id AND s.status = 'live' AND NOT (s.mystery_started_at IS NOT NULL AND s.mystery_revealed_at IS NULL) LIMIT 1) NULLS LAST, f.created_at DESC
      LIMIT 300`,
    [req.user.id]
  );
  res.json(
    rows.map((r) => ({
      id: Number(r.id),
      displayName: r.display_name,
      avatarUrl: r.avatar_url,
      countryCode: r.country_code ? r.country_code.trim() : null,
      verified: !!r.verified,
      liveId: r.live_id ? Number(r.live_id) : null,
      followedAt: r.created_at,
    }))
  );
}));

router.post('/:id/follow', wrap(async (req, res) => {
  const id = v.id(req.params.id);
  if (id === req.user.id) throw badRequest('Tidak bisa mengikuti diri sendiri');
  await target(id);
  await db.query(`INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [req.user.id, id]);
  res.json({ isFollowing: true, ...(await counts(id)) });
}));

router.delete('/:id/follow', wrap(async (req, res) => {
  const id = v.id(req.params.id);
  await db.query(`DELETE FROM follows WHERE follower_id = $1 AND followee_id = $2`, [req.user.id, id]);
  res.json({ isFollowing: false, ...(await counts(id)) });
}));

router.post('/:id/like', wrap(async (req, res) => {
  const id = v.id(req.params.id);
  if (id === req.user.id) throw badRequest('Tidak bisa menyukai diri sendiri');
  const t = await target(id);
  // Pengguna menyukai host; host boleh menyukai pengguna. Pengguna ke pengguna tidak.
  if (t.role !== 'host' && req.user.role !== 'host') throw badRequest('Hanya host yang bisa disukai');
  await db.query(`INSERT INTO likes (user_id, target_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [req.user.id, id]);
  // Cocok: host yang kamu sukai juga pernah menyukaimu
  let matched = false;
  if (t.role === 'host' && req.user.role !== 'host') {
    const { rows } = await db.query(`SELECT 1 FROM likes WHERE user_id = $1 AND target_id = $2`, [id, req.user.id]);
    matched = rows.length > 0;
  }
  res.json({ isLiked: true, matched, ...(await counts(id)) });
}));

router.delete('/:id/like', wrap(async (req, res) => {
  const id = v.id(req.params.id);
  await db.query(`DELETE FROM likes WHERE user_id = $1 AND target_id = $2`, [req.user.id, id]);
  res.json({ isLiked: false, ...(await counts(id)) });
}));

module.exports = router;
