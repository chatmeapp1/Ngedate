const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const v = require('../lib/validate');
const { wrap, badRequest, notFound, conflict } = require('../lib/errors');

/** Kelola akun admin + catatan aktivitas. Semua hanya untuk Owner (dijaga ownerGate). */
const router = express.Router();

const COLS = 'id, username, display_name, is_limited, status, last_login_at, created_at';
const mapAdmin = (r) => ({
  id: Number(r.id),
  username: r.username,
  displayName: r.display_name,
  isOwner: !r.is_limited,
  status: r.status,
  lastLoginAt: r.last_login_at,
  createdAt: r.created_at,
});

router.get('/admins', wrap(async (req, res) => {
  const { rows } = await db.query(`SELECT ${COLS} FROM users WHERE role = 'admin' AND status <> 'deleted' ORDER BY is_limited, id`);
  res.json(rows.map(mapAdmin));
}));

router.post('/admins', wrap(async (req, res) => {
  const username = v.str(req.body.username, 'Username', { min: 3, max: 30, pattern: /^(?!\d+$)[a-zA-Z0-9_.]+$/ }).toLowerCase();
  const password = v.str(req.body.password, 'Password', { min: 8, max: 100 });
  const displayName = v.str(req.body.displayName ?? username, 'Nama', { min: 1, max: 50 });
  const isOwner = v.bool(req.body.isOwner ?? false, 'isOwner');
  const hash = await bcrypt.hash(password, 10);
  try {
    const { rows } = await db.query(
      `INSERT INTO users (username, password_hash, display_name, role, is_limited) VALUES ($1, $2, $3, 'admin', $4) RETURNING ${COLS}`,
      [username, hash, displayName, !isOwner]
    );
    res.status(201).json(mapAdmin(rows[0]));
  } catch (e) {
    if (e.code === '23505') throw conflict('Username sudah dipakai');
    throw e;
  }
}));

router.patch('/admins/:id', wrap(async (req, res) => {
  const id = v.id(req.params.id);
  const { rows: cur } = await db.query(`SELECT id FROM users WHERE id = $1 AND role = 'admin' AND status <> 'deleted'`, [id]);
  if (!cur.length) throw notFound('Admin tidak ditemukan');
  const self = id === req.user.id;
  const b = req.body || {};
  const sets = [];
  const params = [id];
  if (b.isOwner !== undefined) {
    if (self) throw badRequest('Tidak bisa mengubah level akun sendiri');
    params.push(!v.bool(b.isOwner, 'isOwner'));
    sets.push(`is_limited = $${params.length}`);
  }
  if (b.status !== undefined) {
    if (self) throw badRequest('Tidak bisa menonaktifkan akun sendiri');
    params.push(v.str(b.status, 'status', { pattern: /^(active|suspended)$/ }));
    sets.push(`status = $${params.length}`);
  }
  if (b.password !== undefined) {
    params.push(await bcrypt.hash(v.str(b.password, 'Password', { min: 8, max: 100 }), 10));
    sets.push(`password_hash = $${params.length}`);
  }
  if (!sets.length) throw badRequest('Tidak ada yang diubah');
  const { rows } = await db.query(`UPDATE users SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING ${COLS}`, params);
  // Ganti password / nonaktif / turun level: sesi lamanya dicabut
  if (b.password !== undefined || b.status === 'suspended' || b.isOwner === false) {
    await db.query('DELETE FROM refresh_tokens WHERE user_id = $1', [id]);
  }
  res.json(mapAdmin(rows[0]));
}));

router.get('/audit', wrap(async (req, res) => {
  const before = v.int(req.query.before, 'before', { min: 1, optional: true });
  const adminId = v.int(req.query.adminId, 'adminId', { min: 1, optional: true });
  const params = [];
  const where = [];
  if (before) { params.push(before); where.push(`a.id < $${params.length}`); }
  if (adminId) { params.push(adminId); where.push(`a.admin_id = $${params.length}`); }
  const { rows } = await db.query(
    `SELECT a.id, a.admin_id, u.username, a.method, a.path, a.status, a.ip, a.detail, a.created_at
       FROM admin_audit a JOIN users u ON u.id = a.admin_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.id DESC LIMIT 100`,
    params
  );
  res.json(rows.map((r) => ({ id: Number(r.id), adminId: Number(r.admin_id), username: r.username, method: r.method, path: r.path, status: r.status, ip: r.ip, detail: r.detail, createdAt: r.created_at })));
}));

module.exports = router;
