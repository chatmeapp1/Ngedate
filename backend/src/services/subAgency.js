const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../db');
const v = require('../lib/validate');
const economy = require('./economy');
const { getSettings } = require('./settings');
const { badRequest, notFound } = require('../lib/errors');

/**
 * Sub-agency: agency yang mendaftar lewat tautan undangan agency lain (/daftar-agency?ref=KODE).
 * Pendaftaran menunggu persetujuan admin. Setelah disetujui, agency induk menerima sub_agency_rate (bawaan 2%)
 * dari setiap komisi sub-agency (lihat wallet.creditAgency).
 */

async function parentByCode(code) {
  const c = String(code || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{4,16}$/.test(c)) return null;
  const { rows } = await db.query(`SELECT id, name, code FROM agencies WHERE upper(code) = $1 AND active`, [c]);
  return rows[0] || null;
}

async function usernameTaken(username) {
  const { rows } = await db.query(
    `SELECT 1 FROM agencies WHERE lower(username) = lower($1)
     UNION ALL SELECT 1 FROM agency_applications WHERE status = 'pending' AND lower(username) = lower($1) LIMIT 1`,
    [username]
  );
  return rows.length > 0;
}

/** Pendaftaran publik dari tautan undangan agency */
async function apply(body = {}) {
  const parent = await parentByCode(body.ref);
  if (!parent) throw badRequest('Kode agency pengundang tidak ditemukan atau tidak aktif', 'REF_INVALID');
  const name = v.str(body.name, 'Nama agency', { min: 2, max: 80 });
  const contact = v.str(body.contact, 'Nomor WhatsApp / kontak', { min: 6, max: 120 });
  const username = v.str(body.username, 'Username', { min: 4, max: 40, pattern: /^[a-zA-Z0-9._-]+$/ });
  const password = v.str(body.password, 'Password', { min: 8, max: 100 });
  const country = String(body.countryCode || 'ID').toUpperCase() === 'ID' ? 'ID' : 'US';
  if (await usernameTaken(username)) throw badRequest('Username sudah dipakai, pilih yang lain', 'USERNAME_TAKEN');
  try {
    const { rows } = await db.query(
      `INSERT INTO agency_applications (parent_id, name, contact, username, password_hash, country_code)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [parent.id, name, contact, username, await bcrypt.hash(password, 10), country]
    );
    return { id: Number(rows[0].id), parent: parent.name };
  } catch (e) {
    if (e.code === '23505') throw badRequest('Username sudah dipakai, pilih yang lain', 'USERNAME_TAKEN');
    throw e;
  }
}

function mapApp(r) {
  return {
    id: Number(r.id),
    name: r.name,
    contact: r.contact,
    username: r.username,
    countryCode: r.country_code ? r.country_code.trim() : 'ID',
    status: r.status,
    note: r.note,
    parent: r.parent_name ? { id: Number(r.parent_id), name: r.parent_name, code: r.parent_code } : undefined,
    agencyId: r.agency_id ? Number(r.agency_id) : null,
    createdAt: r.created_at,
    reviewedAt: r.reviewed_at,
  };
}

/** Untuk panel agency induk: sub-agency, pendaftaran, dan komisi yang diterima dari tiap sub-agency */
async function forParent(agencyId) {
  const [subs, apps, settings, me] = await Promise.all([
    db.query(
      `SELECT a.id, a.name, a.code, a.active, a.created_at,
              (SELECT COUNT(*) FROM users u WHERE u.agency_id = a.id)::int AS hosts,
              COALESCE((SELECT SUM(e.amount) FROM agency_earnings e WHERE e.agency_id = $1 AND e.sub_agency_id = a.id), 0)::bigint AS earned,
              COALESCE((SELECT SUM(e.amount) FROM agency_earnings e WHERE e.agency_id = $1 AND e.sub_agency_id = a.id AND e.created_at > now() - interval '7 days'), 0)::bigint AS earned7
       FROM agencies a WHERE a.parent_id = $1 ORDER BY earned DESC, a.id`,
      [agencyId]
    ),
    db.query(`SELECT * FROM agency_applications WHERE parent_id = $1 AND status <> 'approved' ORDER BY id DESC LIMIT 50`, [agencyId]),
    getSettings(),
    db.query(`SELECT code FROM agencies WHERE id = $1`, [agencyId]),
  ]);
  return {
    code: me.rows[0] ? me.rows[0].code : null,
    rate: Number(settings.sub_agency_rate ?? 0.02),
    subAgencies: subs.rows.map((r) => ({
      id: Number(r.id),
      name: r.name,
      active: r.active,
      hosts: r.hosts,
      earned: Number(r.earned),
      earned7d: Number(r.earned7),
      joinedAt: r.created_at,
    })),
    applications: apps.rows.map((r) => ({ id: Number(r.id), name: r.name, status: r.status, note: r.note, createdAt: r.created_at })),
  };
}

async function adminList(statusRaw) {
  const status = v.str(statusRaw ?? 'pending', 'status', { pattern: /^(pending|approved|rejected)$/ });
  const { rows } = await db.query(
    `SELECT ap.*, p.name AS parent_name, p.code AS parent_code
     FROM agency_applications ap JOIN agencies p ON p.id = ap.parent_id
     WHERE ap.status = $1 ORDER BY ap.id DESC LIMIT 100`,
    [status]
  );
  return rows.map(mapApp);
}

async function adminApprove(idRaw, body = {}) {
  const id = v.id(idRaw);
  const rate = body.commissionRate === undefined || body.commissionRate === null ? economy.DEFAULT_AGENCY_RATE : Number(body.commissionRate);
  if (!Number.isFinite(rate) || rate < 0 || rate > 1) throw badRequest('Komisi tidak valid');
  await economy.guard(db, { agencyRate: rate });
  return db.tx(async (client) => {
    const { rows } = await client.query(`SELECT * FROM agency_applications WHERE id = $1 FOR UPDATE`, [id]);
    const ap = rows[0];
    if (!ap) throw notFound('Pendaftaran tidak ditemukan');
    if (ap.status !== 'pending') throw badRequest('Pendaftaran sudah diproses');
    const { rows: pr } = await client.query(`SELECT id FROM agencies WHERE id = $1`, [ap.parent_id]);
    if (!pr.length) throw badRequest('Agency pengundang tidak ada');
    let agency;
    for (let i = 0; i < 5 && !agency; i++) {
      const code = crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 6);
      try {
        await client.query('SAVEPOINT sa');
        const r = await client.query(
          `INSERT INTO agencies (name, code, commission_rate, contact, username, password_hash, password_changed_at, country_code, parent_id)
           VALUES ($1, $2, $3, $4, $5, $6, now(), $7, $8) RETURNING *`,
          [ap.name, code, rate, ap.contact, ap.username, ap.password_hash, ap.country_code, ap.parent_id]
        );
        agency = r.rows[0];
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT sa');
        if (e.code !== '23505') throw e;
        if (String(e.constraint || e.detail || '').toLowerCase().includes('username')) throw badRequest('Username sudah dipakai agency lain', 'USERNAME_TAKEN');
      }
    }
    if (!agency) throw badRequest('Gagal membuat kode agency, coba lagi');
    await client.query(`UPDATE agency_applications SET status = 'approved', agency_id = $2, reviewed_at = now() WHERE id = $1`, [id, agency.id]);
    return { id: Number(agency.id), code: agency.code, name: agency.name };
  });
}

async function adminReject(idRaw, body = {}) {
  const id = v.id(idRaw);
  const note = v.str(body.note, 'Alasan', { max: 200, optional: true }) ?? null;
  const { rowCount } = await db.query(
    `UPDATE agency_applications SET status = 'rejected', note = $2, reviewed_at = now() WHERE id = $1 AND status = 'pending'`,
    [id, note]
  );
  if (!rowCount) throw badRequest('Pendaftaran tidak ditemukan atau sudah diproses');
  return { ok: true };
}

module.exports = { parentByCode, apply, forParent, adminList, adminApprove, adminReject };
