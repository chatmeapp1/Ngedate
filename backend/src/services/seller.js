const db = require('../db');
const v = require('../lib/validate');
const wallet = require('./wallet');
const membership = require('./membership');
const { ApiError, badRequest, notFound, forbidden } = require('../lib/errors');

/**
 * Seller koin: akun user yang ditunjuk admin. Seller mengirim koin dari STOK SELLER (users.seller_coins), terpisah dari
 * saldo koin pribadinya: koin game/gift tidak bisa dijual dan stok tidak bisa dipakai main. Stok diisi admin.
 * Bagi penerima dihitung seperti top up: total top up naik, jadi level/VIP ikut naik.
 */
const MAX_TRANSFER = 1e9;

/** Ubah stok seller (dalam transaksi) + catat log. Ditolak bila stok tidak cukup. */
async function changeStock(client, sellerId, amount, reason, extra = {}) {
  const { rows } = await client.query(
    `UPDATE users SET seller_coins = seller_coins + $2 WHERE id = $1 AND seller_coins + $2 >= 0 RETURNING seller_coins`,
    [sellerId, amount]
  );
  if (!rows.length) throw new ApiError(402, 'INSUFFICIENT_STOCK', 'Stok coin seller tidak cukup');
  const bal = Number(rows[0].seller_coins);
  await client.query(
    `INSERT INTO seller_stock_log (seller_id, amount, balance_after, reason, transfer_id, admin_id, note) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [sellerId, amount, bal, reason, extra.transferId || null, extra.adminId || null, extra.note || null]
  );
  return bal;
}

async function stockOf(sellerId) {
  await assertSeller(db, sellerId);
  const { rows } = await db.query(`SELECT seller_coins FROM users WHERE id = $1`, [sellerId]);
  return { stock: Number(rows[0].seller_coins) };
}

const brief = (u) => ({ id: Number(u.id), displayName: u.display_name, username: u.username, avatarUrl: u.avatar_url, role: u.role });

async function assertSeller(client, sellerId) {
  const { rows } = await client.query(`SELECT is_seller, status FROM users WHERE id = $1`, [sellerId]);
  if (!rows.length || !rows[0].is_seller || rows[0].status !== 'active') throw forbidden('Akun ini bukan seller');
}

/** Cek tujuan transfer sebelum dikirim (nama + foto untuk konfirmasi). */
async function lookup(sellerId, targetIdRaw) {
  await assertSeller(db, sellerId);
  const targetId = v.id(targetIdRaw, 'userId');
  const { rows } = await db.query(`SELECT id, display_name, username, avatar_url, role, status FROM users WHERE id = $1`, [targetId]);
  if (!rows.length || rows[0].status !== 'active') throw notFound('User tidak ditemukan');
  if (rows[0].role !== 'user') throw new ApiError(422, 'NOT_USER', 'Koin hanya bisa dikirim ke akun user');
  if (Number(rows[0].id) === sellerId) throw badRequest('Tidak bisa mengirim ke diri sendiri');
  return brief(rows[0]);
}

async function transfer(sellerId, targetIdRaw, amountRaw) {
  const targetId = v.id(targetIdRaw, 'userId');
  const amount = v.int(amountRaw, 'amount', { min: 1, max: MAX_TRANSFER });
  if (targetId === sellerId) throw badRequest('Tidak bisa mengirim ke diri sendiri');
  return db.tx(async (client) => {
    await assertSeller(client, sellerId);
    const { rows } = await client.query(`SELECT id, display_name, username, avatar_url, role, status FROM users WHERE id = $1`, [targetId]);
    if (!rows.length || rows[0].status !== 'active') throw notFound('User tidak ditemukan');
    if (rows[0].role !== 'user') throw new ApiError(422, 'NOT_USER', 'Koin hanya bisa dikirim ke akun user');
    await wallet.lockUsers(client, [sellerId, targetId]);
    const { rows: t } = await client.query(`INSERT INTO seller_transfers (seller_id, user_id, amount) VALUES ($1, $2, $3) RETURNING id, created_at`, [sellerId, targetId, amount]);
    const ref = { type: 'seller', id: Number(t[0].id) };
    const stock = await changeStock(client, sellerId, -amount, 'transfer', { transferId: Number(t[0].id), note: `Ke ID ${targetId}` });
    await wallet.creditCoins(client, targetId, amount, 'seller_topup', { ...ref, note: `Dari seller ID ${sellerId}` });
    await membership.addTopup(client, targetId, amount); // dihitung sebagai top up: level/VIP penerima naik
    return { id: Number(t[0].id), amount, stock, to: brief(rows[0]), createdAt: t[0].created_at };
  });
}

async function history(sellerId, limit = 50) {
  await assertSeller(db, sellerId);
  const { rows } = await db.query(
    `SELECT t.id, t.amount, t.created_at, u.id AS uid, u.display_name, u.username, u.avatar_url, u.role
       FROM seller_transfers t JOIN users u ON u.id = t.user_id WHERE t.seller_id = $1 ORDER BY t.id DESC LIMIT $2`,
    [sellerId, limit]
  );
  return rows.map((r) => ({ id: Number(r.id), amount: Number(r.amount), createdAt: r.created_at, to: brief({ ...r, id: r.uid }) }));
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

async function list() {
  const { rows } = await db.query(
    `SELECT u.id, u.display_name, u.username, u.avatar_url, u.role, u.seller_coins, u.status,
            (SELECT COALESCE(SUM(amount), 0) FROM seller_transfers WHERE seller_id = u.id)::bigint AS sent,
            (SELECT COUNT(*) FROM seller_transfers WHERE seller_id = u.id)::int AS count
       FROM users u WHERE u.is_seller ORDER BY u.id`
  );
  return rows.map((r) => ({ ...brief(r), stock: Number(r.seller_coins), status: r.status, sent: Number(r.sent), count: r.count }));
}

async function setSeller(userIdRaw, on) {
  const userId = v.id(userIdRaw, 'userId');
  const { rows } = await db.query(`SELECT id, role FROM users WHERE id = $1`, [userId]);
  if (!rows.length) throw notFound('User tidak ditemukan');
  if (on && rows[0].role !== 'user') throw new ApiError(422, 'NOT_USER', 'Hanya akun user yang bisa dijadikan seller');
  await db.query(`UPDATE users SET is_seller = $2 WHERE id = $1`, [userId, !!on]);
  return { ok: true };
}

/** Admin menambah/mengurangi stok koin seller (tidak menaikkan level/VIP seller). */
async function adjustStock(adminId, sellerIdRaw, amountRaw, noteRaw) {
  const sellerId = v.id(sellerIdRaw, 'sellerId');
  const amount = v.int(amountRaw, 'amount', { min: -1e12, max: 1e12 });
  if (amount === 0) throw badRequest('amount tidak boleh 0');
  const note = v.str(noteRaw, 'note', { max: 200, optional: true });
  return db.tx(async (client) => {
    await assertSeller(client, sellerId);
    await wallet.lockUsers(client, [sellerId]);
    const stock = await changeStock(client, sellerId, amount, amount > 0 ? 'admin_add' : 'admin_sub', { adminId, note });
    return { stock };
  });
}

async function transfers(sellerId) {
  const params = [];
  let where = '';
  if (sellerId) {
    params.push(sellerId);
    where = 'WHERE t.seller_id = $1';
  }
  const { rows } = await db.query(
    `SELECT t.id, t.amount, t.created_at, s.id AS sid, s.display_name AS sname, s.username AS susername, u.id AS uid, u.display_name AS uname, u.username AS uusername
       FROM seller_transfers t JOIN users s ON s.id = t.seller_id JOIN users u ON u.id = t.user_id ${where} ORDER BY t.id DESC LIMIT 100`,
    params
  );
  return rows.map((r) => ({
    id: Number(r.id),
    amount: Number(r.amount),
    createdAt: r.created_at,
    seller: { id: Number(r.sid), displayName: r.sname, username: r.susername },
    to: { id: Number(r.uid), displayName: r.uname, username: r.uusername },
  }));
}

module.exports = { stockOf, lookup, transfer, history, list, setSeller, adjustStock, transfers };
