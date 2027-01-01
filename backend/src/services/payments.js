const crypto = require('crypto');
const db = require('../db');
const config = require('../config');
const wallet = require('./wallet');
const membership = require('./membership');
const { getSettings } = require('./settings');
const { badRequest, notFound, ApiError } = require('../lib/errors');

/**
 * Top up koin lewat Midtrans Snap atau DOKU Checkout (dipilih admin di menu Paket koin).
 * Midtrans:
 * Alur: app minta pesanan -> server buat transaksi Snap -> pengguna bayar di halaman Midtrans
 * -> Midtrans memanggil webhook -> server memeriksa tanda tangan lalu menambah koin (sekali saja).
 * Kunci Midtrans hanya dibaca dari environment server.
 */
const configured = () => !!config.midtransServerKey;
const dokuConfigured = () => !!(config.dokuClientId && config.dokuSecretKey);
// Penyedia aktif: dipilih admin (Paket koin) DAN kuncinya terpasang di server; null = mati (app memakai WhatsApp)
function provider(settings) {
  const g = Number(settings && settings.topup_gateway);
  if (g === 1 && configured()) return 'midtrans';
  if (g === 2 && dokuConfigured()) return 'doku';
  return null;
}
const enabled = (settings) => provider(settings) !== null;
const dokuBase = () => (config.dokuSandbox ? 'https://api-sandbox.doku.com' : 'https://api.doku.com');

// Tanda tangan DOKU: HMAC-SHA256 (Secret Key) atas Client-Id, Request-Id, Request-Timestamp, Request-Target dan Digest isi
function dokuSignature({ clientId, requestId, timestamp, target, body }) {
  const lines = [`Client-Id:${clientId}`, `Request-Id:${requestId}`, `Request-Timestamp:${timestamp}`, `Request-Target:${target}`];
  if (body !== undefined && body !== null) lines.push(`Digest:${crypto.createHash('sha256').update(body).digest('base64')}`);
  return 'HMACSHA256=' + crypto.createHmac('sha256', config.dokuSecretKey).update(lines.join('\n')).digest('base64');
}

// Metode di layar app -> payment_method_types DOKU (null = semua metode yang aktif di akun DOKU)
const DOKU_METHODS = {
  qris: ['QRIS'],
  shopeepay: ['EMONEY_SHOPEE_PAY'],
  bank: ['VIRTUAL_ACCOUNT_BCA', 'VIRTUAL_ACCOUNT_BANK_MANDIRI', 'VIRTUAL_ACCOUNT_BRI', 'VIRTUAL_ACCOUNT_BNI', 'VIRTUAL_ACCOUNT_BANK_PERMATA', 'VIRTUAL_ACCOUNT_DOKU'],
  gopay: null,
  all: null,
};

async function dokuCheckout({ orderId, amount, itemName, userId, name, method }) {
  const target = '/checkout/v1/payment';
  const send = async (types) => {
    const body = JSON.stringify({
      order: { amount, invoice_number: orderId, currency: 'IDR', line_items: [{ name: itemName, price: amount, quantity: 1 }] },
      payment: { payment_due_date: 120, ...(types ? { payment_method_types: types } : {}) },
      customer: { id: String(userId), name },
      ...(config.dokuNotifyUrl ? { additional_info: { override_notification_url: config.dokuNotifyUrl } } : {}),
    });
    const requestId = crypto.randomUUID();
    const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const res = await fetch(dokuBase() + target, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'Client-Id': config.dokuClientId,
        'Request-Id': requestId,
        'Request-Timestamp': timestamp,
        Signature: dokuSignature({ clientId: config.dokuClientId, requestId, timestamp, target, body }),
      },
      body,
    });
    return { res, data: await res.json().catch(() => ({})) };
  };
  let out;
  try {
    const types = DOKU_METHODS[method] || null;
    out = await send(types);
    // Metode yang belum aktif di akun DOKU ditolak: coba lagi dengan semua metode yang tersedia
    if (!out.res.ok && types) out = await send(null);
  } catch {
    throw new ApiError(502, 'PAYMENT_UNAVAILABLE', 'Layanan pembayaran tidak terjangkau, coba lagi');
  }
  const url = out.data && out.data.response && out.data.response.payment && out.data.response.payment.url;
  if (!out.res.ok || !url) {
    console.error('[doku] gagal membuat pembayaran:', out.res.status, JSON.stringify(out.data).slice(0, 300));
    throw new ApiError(502, 'PAYMENT_FAILED', 'Gagal membuat pembayaran, coba lagi nanti');
  }
  return { token: out.data.response.payment.token_id || null, url };
}
const sandbox = () => config.midtransServerKey.startsWith('SB-');
const apiBase = () => (sandbox() ? 'https://app.sandbox.midtrans.com' : 'https://app.midtrans.com');

// Metode yang bisa dipilih di layar app -> daftar enabled_payments Snap (kosong = semua metode)
const METHODS = {
  qris: ['other_qris'], // QRIS umum (butuh QRIS GoPay atau ShopeePay aktif di akun Midtrans)
  gopay: ['gopay'],
  shopeepay: ['shopeepay'],
  bank: ['bca_va', 'bni_va', 'bri_va', 'permata_va', 'echannel', 'other_va'],
  all: null,
};

async function createOrder(userId, packageId, method = 'all', promo = false) {
  if (!Object.prototype.hasOwnProperty.call(METHODS, method)) throw badRequest('Metode pembayaran tidak dikenal', 'BAD_METHOD');
  const via = provider(await getSettings());
  if (!via) throw badRequest('Pembayaran otomatis belum aktif', 'PAYMENT_DISABLED');
  let p;
  let promoId = null;
  if (promo) {
    const { rows } = await db.query(`SELECT id, day1 + day2 + day3 AS coins, price_idr FROM topup_promos WHERE id = $1 AND active`, [packageId]);
    if (!rows.length) throw notFound('Promo tidak ditemukan');
    const { rows: had } = await db.query(`SELECT 1 FROM promo_purchases WHERE user_id = $1 AND promo_id = $2`, [userId, packageId]);
    if (had.length) throw badRequest('Promo ini sudah pernah kamu beli', 'PROMO_USED');
    p = rows[0];
    promoId = Number(p.id);
  } else {
    const { rows: pk } = await db.query(`SELECT id, coins, price_idr FROM coin_packages WHERE id = $1 AND active`, [packageId]);
    if (!pk.length) throw notFound('Paket tidak ditemukan');
    p = pk[0];
  }
  const coins = Number(p.coins);
  const amount = Number(p.price_idr);
  const { rows: u } = await db.query(`SELECT display_name FROM users WHERE id = $1`, [userId]);
  const orderId = `AMR-${userId}-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  const itemName = (promo ? `Promo 3 hari ${coins.toLocaleString('id-ID')} koin` : `${coins.toLocaleString('id-ID')} koin Amora`).slice(0, 50);
  const custName = String((u[0] && u[0].display_name) || 'Pengguna').slice(0, 40);

  if (via === 'doku') {
    const d = await dokuCheckout({ orderId, amount, itemName, userId, name: custName, method });
    await db.query(
      `INSERT INTO topup_orders (order_id, user_id, package_id, coins, amount, snap_token, redirect_url, promo_id, provider) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'doku')`,
      [orderId, userId, promo ? null : p.id, coins, amount, d.token, d.url, promoId]
    );
    return { orderId, redirectUrl: d.url, amount, coins };
  }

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
        item_details: [{ id: `${promo ? 'promo' : 'pkg'}-${p.id}`, price: amount, quantity: 1, name: itemName }],
        customer_details: { first_name: custName },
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
    `INSERT INTO topup_orders (order_id, user_id, package_id, coins, amount, snap_token, redirect_url, promo_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [orderId, userId, promo ? null : p.id, coins, amount, data.token, data.redirect_url, promoId]
  );
  return { orderId, redirectUrl: data.redirect_url, amount, coins };
}

async function orderStatus(userId, orderId) {
  const { rows } = await db.query(
    `SELECT order_id, status, coins, amount, bonus_coins, redirect_url, promo_id FROM topup_orders WHERE order_id = $1 AND user_id = $2`,
    [orderId, userId]
  );
  if (!rows.length) throw notFound('Pesanan tidak ditemukan');
  const r = rows[0];
  return { orderId: r.order_id, status: r.status, coins: Number(r.coins), amount: Number(r.amount), bonusCoins: r.bonus_coins, promo: r.promo_id !== null, redirectUrl: r.status === 'pending' ? r.redirect_url : null };
}

function validSignature(n) {
  if (!n || !n.order_id || !n.status_code || !n.gross_amount || !n.signature_key) return false;
  // Midtrans kini menandatangani dengan Signature Secret Key; akun lama memakai Server Key. Terima keduanya.
  const keys = [config.midtransSignatureKey, config.midtransServerKey].filter(Boolean);
  const got = Buffer.from(String(n.signature_key));
  return keys.some((k) => {
    const expected = Buffer.from(crypto.createHash('sha512').update(`${n.order_id}${n.status_code}${n.gross_amount}${k}`).digest('hex'));
    return expected.length === got.length && crypto.timingSafeEqual(expected, got);
  });
}

/** Memproses notifikasi Midtrans. Mengembalikan { credited, userId } agar pemanggil bisa mengirim realtime. */
async function handleNotification(n) {
  if (!configured() || !validSignature(n)) throw new ApiError(401, 'BAD_SIGNATURE', 'Tanda tangan tidak valid');
  const ts = n.transaction_status;
  return settle({
    provider: 'midtrans',
    orderId: n.order_id,
    amount: n.gross_amount,
    paid: ts === 'settlement' || (ts === 'capture' && n.fraud_status === 'accept'),
    failed: ['deny', 'cancel', 'failure'].includes(ts),
    expired: ts === 'expire',
    paymentType: n.payment_type || null,
  });
}

/** Notifikasi DOKU (HTTP Notification). headers = header permintaan, raw = isi mentah, target = path webhook. */
async function handleDokuNotification(headers, raw, target) {
  const got = String(headers['signature'] || '');
  const clientId = String(headers['client-id'] || '');
  const requestId = String(headers['request-id'] || '');
  const timestamp = String(headers['request-timestamp'] || '');
  if (!dokuConfigured() || !raw || !got || clientId !== config.dokuClientId) throw new ApiError(401, 'BAD_SIGNATURE', 'Tanda tangan tidak valid');
  const expected = Buffer.from(dokuSignature({ clientId, requestId, timestamp, target, body: raw }));
  const g = Buffer.from(got);
  if (expected.length !== g.length || !crypto.timingSafeEqual(expected, g)) throw new ApiError(401, 'BAD_SIGNATURE', 'Tanda tangan tidak valid');
  let n;
  try {
    n = JSON.parse(raw.toString('utf8'));
  } catch {
    throw badRequest('Isi notifikasi tidak valid', 'BAD_BODY');
  }
  const st = String((n.transaction && n.transaction.status) || '').toUpperCase();
  return settle({
    provider: 'doku',
    orderId: n.order && n.order.invoice_number,
    amount: n.order && n.order.amount,
    paid: st === 'SUCCESS',
    failed: st === 'FAILED',
    expired: st === 'EXPIRED',
    paymentType: (n.channel && n.channel.id) || (n.service && n.service.id) || null,
  });
}

async function settle({ provider: via, orderId, amount, paid, failed, expired, paymentType }) {
  const n = { payment_type: paymentType };
  const out = await db.tx(async (client) => {
    const { rows } = await client.query(`SELECT * FROM topup_orders WHERE order_id = $1 FOR UPDATE`, [String(orderId || '')]);
    if (!rows.length) return { unknown: true };
    const o = rows[0];
    if ((o.provider || 'midtrans') !== via) return { unknown: true };
    if (o.status === 'paid') return { credited: false, userId: Number(o.user_id) };
    if (Number(amount) !== Number(o.amount)) throw badRequest('Jumlah tidak cocok', 'AMOUNT_MISMATCH');
    if (!paid) {
      if (failed || expired) await client.query(`UPDATE topup_orders SET status = $2 WHERE order_id = $1`, [o.order_id, expired ? 'expired' : 'failed']);
      return { credited: false, userId: Number(o.user_id) };
    }
    const userId = Number(o.user_id);
    const coins = Number(o.coins);
    await client.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [userId]);
    const settings = await getSettings(client);
    if (o.promo_id) {
      // Promo 3 hari: koin tidak langsung masuk, diklaim per hari. Dihitung sebagai top up senilai harga bayar (level/VIP, undangan).
      const equiv = Math.floor(Number(o.amount) / Math.max(0.01, Number(settings.coin_price_idr) || 1));
      const referralPaid = await require('./referral').payReferrer(client, userId, equiv, settings);
      await membership.addTopup(client, userId, equiv);
      const { rows: pu } = await client.query(
        `INSERT INTO promo_purchases (user_id, promo_id, order_id, start_date) VALUES ($1, $2, $3, (now() AT TIME ZONE 'Asia/Jakarta')::date) ON CONFLICT DO NOTHING RETURNING id`,
        [userId, o.promo_id, o.order_id]
      );
      // Koin hari pertama langsung masuk saat pembayaran diterima; hari berikutnya diklaim manual
      let day1 = 0;
      if (pu.length) {
        const { rows: pr } = await client.query(`SELECT day1 FROM topup_promos WHERE id = $1`, [o.promo_id]);
        day1 = Number(pr[0] ? pr[0].day1 : 0);
        await client.query(`INSERT INTO promo_claims (purchase_id, day_no, coins) VALUES ($1, 1, $2) ON CONFLICT DO NOTHING`, [pu[0].id, day1]);
        if (day1 > 0) await wallet.creditCoins(client, userId, day1, 'topup', { type: 'promo', note: 'promo-day-1' });
      } else {
        // Promo yang sama terbayar dua kali (dua pesanan dibuat sebelum salah satunya lunas): koin seluruh paket langsung masuk,
        // supaya pembayaran kedua tidak hilang
        day1 = coins;
        if (coins > 0) await wallet.creditCoins(client, userId, coins, 'topup', { type: via, note: `${o.order_id} promo-duplicate` });
      }
      await client.query(`UPDATE topup_orders SET status = 'paid', paid_at = now(), payment_type = $2 WHERE order_id = $1`, [o.order_id, n.payment_type || null]);
      return { credited: true, promo: true, userId, coins: day1, bonus: 0, referralPaid };
    }
    let bonus = 0;
    if (await membership.firstTopupEligible(client, userId)) bonus = membership.firstTopupBonus(coins, settings);
    const referralPaid = await require('./referral').payReferrer(client, userId, coins, settings);
    await membership.addTopup(client, userId, coins);
    await wallet.creditCoins(client, userId, coins, 'topup', { type: via, note: o.order_id });
    if (bonus > 0) await wallet.creditCoins(client, userId, bonus, 'first_topup_bonus', { type: via, note: 'Bonus top up pertama' });
    await client.query(`UPDATE topup_orders SET status = 'paid', paid_at = now(), payment_type = $2, bonus_coins = $3 WHERE order_id = $1`, [o.order_id, n.payment_type || null, bonus]);
    return { credited: true, userId, coins, bonus, referralPaid };
  });
  return out;
}

const TODAY_WIB = `(now() AT TIME ZONE 'Asia/Jakarta')::date`;

/** Promo aktif untuk pengguna ini (null bila tidak ada / semua hari sudah diklaim). */
async function promoFor(client, userId) {
  const { rows } = await client.query(`SELECT * FROM topup_promos WHERE active ORDER BY id LIMIT 1`);
  if (!rows.length) return null;
  const p = rows[0];
  const days = [p.day1, p.day2, p.day3];
  const base = {
    id: Number(p.id),
    title: p.title,
    priceIdr: Number(p.price_idr),
    originalPriceIdr: Number(p.original_price_idr),
    days,
  };
  const { rows: pu } = await client.query(
    `SELECT id, (${TODAY_WIB} - start_date) AS elapsed FROM promo_purchases WHERE user_id = $1 AND promo_id = $2`,
    [userId, p.id]
  );
  if (!pu.length) return { ...base, purchased: false, status: days.map(() => 'locked') };
  const { rows: cl } = await client.query(`SELECT day_no FROM promo_claims WHERE purchase_id = $1`, [pu[0].id]);
  const got = new Set(cl.map((r) => Number(r.day_no)));
  const elapsed = Number(pu[0].elapsed);
  const status = days.map((_, i) => (got.has(i + 1) ? 'claimed' : elapsed >= i ? 'claimable' : 'locked'));
  if (status.every((x) => x === 'claimed')) return null;
  return { ...base, purchased: true, status };
}

async function claimPromoDay(userId, day) {
  if (![1, 2, 3].includes(day)) throw badRequest('Hari tidak valid', 'BAD_DAY');
  return db.tx(async (client) => {
    await client.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [userId]);
    const { rows } = await client.query(
      `SELECT pu.id, (${TODAY_WIB} - pu.start_date) AS elapsed, p.day1, p.day2, p.day3
         FROM promo_purchases pu JOIN topup_promos p ON p.id = pu.promo_id
        WHERE pu.user_id = $1 ORDER BY pu.id DESC LIMIT 1`,
      [userId]
    );
    if (!rows.length) throw notFound('Kamu belum membeli promo ini');
    const r = rows[0];
    if (Number(r.elapsed) < day - 1) throw badRequest(`Koin hari ke-${day} bisa diklaim mulai hari ke-${day} (login besok)`, 'PROMO_LOCKED');
    const coins = Number(r[`day${day}`]);
    const ins = await client.query(`INSERT INTO promo_claims (purchase_id, day_no, coins) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [r.id, day, coins]);
    if (!ins.rowCount) throw new ApiError(409, 'ALREADY_CLAIMED', 'Koin hari ini sudah diklaim');
    if (coins > 0) await wallet.creditCoins(client, userId, coins, 'topup', { type: 'promo', note: `promo-day-${day}` });
    return { coins };
  });
}

// ---------- Google Play Billing (versi Play Store) ----------
// ID produk di Play Console = "coins_<jumlah koin>", contoh coins_1000. Satu produk sekali pakai (consumable) per paket.
const playProductId = (coins) => `coins_${Number(coins)}`;

/**
 * Memeriksa pembelian Google Play ke server Google lalu menambah koin (sekali per token pembelian).
 * Mengembalikan hasil settle ({ credited, userId, coins, bonus, ... }), atau { pending: true } bila pembayaran masih tertunda.
 */
async function verifyPlayPurchase(userId, productId, purchaseToken) {
  const googlePlay = require('./googlePlay');
  const pid = String(productId || '').trim();
  const token = String(purchaseToken || '').trim();
  const m = /^coins_(\d{1,9})$/.exec(pid);
  if (!m || !token || token.length > 2000) throw badRequest('Data pembelian tidak valid', 'INVALID_PURCHASE');

  const already = async () => {
    const { rows } = await db.query(`SELECT user_id, status, coins FROM topup_orders WHERE purchase_token = $1`, [token]);
    if (!rows.length) return null;
    if (Number(rows[0].user_id) !== Number(userId)) throw new ApiError(409, 'PURCHASE_USED', 'Pembelian ini sudah dipakai akun lain');
    return { credited: false, already: true, userId: Number(userId), coins: Number(rows[0].coins), status: rows[0].status };
  };
  const done = await already();
  if (done && done.status === 'paid') return done;

  // Paket tetap dihormati walau sudah dinonaktifkan: pengguna sudah membayar ke Google
  const { rows: pk } = await db.query(`SELECT id, coins, price_idr FROM coin_packages WHERE coins = $1 ORDER BY active DESC, id LIMIT 1`, [Number(m[1])]);
  if (!pk.length) throw notFound('Paket koin untuk produk ini tidak ditemukan');
  const p = pk[0];

  const gp = await googlePlay.getPurchase(pid, token);
  if (!gp) throw badRequest('Pembelian tidak dikenali Google Play', 'INVALID_PURCHASE');
  if (Number(gp.purchaseState) === 2) return { pending: true };
  if (Number(gp.purchaseState) !== 0) throw badRequest('Pembelian dibatalkan', 'PURCHASE_CANCELLED');
  if (gp.obfuscatedExternalAccountId && String(gp.obfuscatedExternalAccountId) !== String(userId)) {
    throw new ApiError(403, 'PURCHASE_OTHER_USER', 'Pembelian ini milik akun lain');
  }

  const orderId = String(gp.orderId || `GP-${crypto.createHash('sha256').update(token).digest('hex').slice(0, 24)}`).slice(0, 80);
  const amount = Number(p.price_idr);
  await db.query(
    `INSERT INTO topup_orders (order_id, user_id, package_id, coins, amount, provider, purchase_token) VALUES ($1, $2, $3, $4, $5, 'play', $6) ON CONFLICT DO NOTHING`,
    [orderId, userId, p.id, Number(p.coins), amount, token]
  );
  const again = await already();
  if (!again) throw new ApiError(409, 'PURCHASE_CONFLICT', 'Pesanan bentrok, coba lagi');
  const r = await settle({ provider: 'play', orderId, amount, paid: true, paymentType: Number(gp.purchaseType) === 0 ? 'google_play_test' : 'google_play' });
  if (r.unknown) throw new ApiError(409, 'PURCHASE_CONFLICT', 'Pesanan bentrok, coba lagi');
  await googlePlay.consume(pid, token);
  return r;
}

module.exports = { playProductId, verifyPlayPurchase, promoFor, claimPromoDay, METHODS, enabled, provider, configured, dokuConfigured, dokuSignature, sandbox, createOrder, orderStatus, handleNotification, handleDokuNotification };
