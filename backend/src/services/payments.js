const crypto = require('crypto');
const db = require('../db');
const config = require('../config');
const wallet = require('./wallet');
const membership = require('./membership');
const { getSettings } = require('./settings');
const { badRequest, notFound, ApiError } = require('../lib/errors');

/**
 * Top up koin lewat Midtrans Snap.
 * Alur: app minta pesanan -> server buat transaksi Snap -> pengguna bayar di halaman Midtrans
 * -> Midtrans memanggil webhook -> server memeriksa tanda tangan lalu menambah koin (sekali saja).
 * Kunci Midtrans hanya dibaca dari environment server.
 */
const enabled = () => !!config.midtransServerKey;
const sandbox = () => config.midtransServerKey.startsWith('SB-');
const apiBase = () => (sandbox() ? 'https://app.sandbox.midtrans.com' : 'https://app.midtrans.com');

// Metode yang bisa dipilih di layar app -> daftar enabled_payments Snap (kosong = semua metode)
const METHODS = {
  qris: ['qris'],
  gopay: ['gopay'],
  shopeepay: ['shopeepay'],
  bank: ['bca_va', 'bni_va', 'bri_va', 'permata_va', 'echannel', 'other_va'],
  all: null,
};

async function createOrder(userId, packageId, method = 'all') {
  if (!Object.prototype.hasOwnProperty.call(METHODS, method)) throw badRequest('Metode pembayaran tidak dikenal', 'BAD_METHOD');
  if (!enabled()) throw badRequest('Pembayaran otomatis belum aktif', 'PAYMENT_DISABLED');
  const { rows: pk } = await db.query(`SELECT id, coins, price_idr FROM coin_packages WHERE id = $1 AND active`, [packageId]);
  if (!pk.length) throw notFound('Paket tidak ditemukan');
  const p = pk[0];
  const coins = Number(p.coins);
  const amount = Number(p.price_idr);
  const { rows: u } = await db.query(`SELECT display_name FROM users WHERE id = $1`, [userId]);
  const orderId = `AMR-${userId}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;

  let res;
  try {
    res = await fetch(`${apiBase()}/snap/v1/transactions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        authorization: 'Basic ' + Buffer.from(config.midtransServerKey + ':').toString('base64'),
      },
      body: JSON.stringify({
        transaction_details: { order_id: orderId, gross_amount: amount },
        item_details: [{ id: `pkg-${p.id}`, price: amount, quantity: 1, name: `${coins.toLocaleString('id-ID')} koin Amora`.slice(0, 50) }],
        customer_details: { first_name: String((u[0] && u[0].display_name) || 'Pengguna').slice(0, 40) },
        expiry: { unit: 'hours', duration: 2 },
        ...(METHODS[method] ? { enabled_payments: METHODS[method] } : {}),
      }),
    });
  } catch {
    throw new ApiError(502, 'PAYMENT_UNAVAILABLE', 'Layanan pembayaran tidak terjangkau, coba lagi');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token || !data.redirect_url) {
    console.error('[midtrans] gagal membuat transaksi:', res.status, JSON.stringify(data).slice(0, 300));
    throw new ApiError(502, 'PAYMENT_FAILED', 'Gagal membuat pembayaran, coba lagi nanti');
  }
  await db.query(
    `INSERT INTO topup_orders (order_id, user_id, package_id, coins, amount, snap_token, redirect_url) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [orderId, userId, p.id, coins, amount, data.token, data.redirect_url]
  );
  return { orderId, redirectUrl: data.redirect_url, amount, coins };
}

async function orderStatus(userId, orderId) {
  const { rows } = await db.query(
    `SELECT order_id, status, coins, amount, bonus_coins, redirect_url FROM topup_orders WHERE order_id = $1 AND user_id = $2`,
    [orderId, userId]
  );
  if (!rows.length) throw notFound('Pesanan tidak ditemukan');
  const r = rows[0];
  return { orderId: r.order_id, status: r.status, coins: Number(r.coins), amount: Number(r.amount), bonusCoins: r.bonus_coins, redirectUrl: r.status === 'pending' ? r.redirect_url : null };
}

function validSignature(n) {
  if (!n || !n.order_id || !n.status_code || !n.gross_amount || !n.signature_key) return false;
  const expected = crypto.createHash('sha512').update(`${n.order_id}${n.status_code}${n.gross_amount}${config.midtransServerKey}`).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(String(n.signature_key));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Memproses notifikasi Midtrans. Mengembalikan { credited, userId } agar pemanggil bisa mengirim realtime. */
async function handleNotification(n) {
  if (!enabled() || !validSignature(n)) throw new ApiError(401, 'BAD_SIGNATURE', 'Tanda tangan tidak valid');
  const ts = n.transaction_status;
  const paid = ts === 'settlement' || (ts === 'capture' && n.fraud_status === 'accept');
  const failed = ['deny', 'cancel', 'failure'].includes(ts);
  const expired = ts === 'expire';

  const out = await db.tx(async (client) => {
    const { rows } = await client.query(`SELECT * FROM topup_orders WHERE order_id = $1 FOR UPDATE`, [n.order_id]);
    if (!rows.length) return { unknown: true };
    const o = rows[0];
    if (o.status === 'paid') return { credited: false, userId: Number(o.user_id) };
    if (Number(n.gross_amount) !== Number(o.amount)) throw badRequest('Jumlah tidak cocok', 'AMOUNT_MISMATCH');
    if (!paid) {
      if (failed || expired) await client.query(`UPDATE topup_orders SET status = $2 WHERE order_id = $1`, [o.order_id, expired ? 'expired' : 'failed']);
      return { credited: false, userId: Number(o.user_id) };
    }
    const userId = Number(o.user_id);
    const coins = Number(o.coins);
    await client.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [userId]);
    const settings = await getSettings(client);
    let bonus = 0;
    if (await membership.firstTopupEligible(client, userId)) bonus = membership.firstTopupBonus(coins, settings);
    const referralPaid = await require('./referral').payReferrer(client, userId, coins, settings);
    await membership.addTopup(client, userId, coins);
    await wallet.creditCoins(client, userId, coins, 'topup', { type: 'midtrans', note: o.order_id });
    if (bonus > 0) await wallet.creditCoins(client, userId, bonus, 'first_topup_bonus', { type: 'midtrans', note: 'Bonus top up pertama' });
    await client.query(`UPDATE topup_orders SET status = 'paid', paid_at = now(), payment_type = $2, bonus_coins = $3 WHERE order_id = $1`, [o.order_id, n.payment_type || null, bonus]);
    return { credited: true, userId, coins, bonus, referralPaid };
  });
  return out;
}

module.exports = { METHODS, enabled, sandbox, createOrder, orderStatus, handleNotification };
