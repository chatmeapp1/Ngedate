const express = require('express');
const db = require('../db');
const v = require('../lib/validate');
const wallet = require('../services/wallet');
const realtime = require('../realtime');
const { getSettings, updateSettings } = require('../services/settings');
const { wrap, badRequest, notFound, forbidden } = require('../lib/errors');
const { notify, money } = require('../services/notifications');
const crypto = require('crypto');
const storage = require('../lib/storage');
const { describe } = require('../lib/gestures');
const { publicUser } = require('./serializers');
const { mapGift } = require('./gifts');
const { REPORT_REASONS } = require('../services/safety');
const withdraw = require('../services/withdraw');
const economy = require('../services/economy');
const membership = require('../services/membership');
const agencyPanel = require('../services/agencyPanel');

const { ownerGate, audit, STAFF_SETTINGS_WRITE, STAFF_SETTINGS_READ } = require('../middleware/adminAccess');

const router = express.Router();
// Catatan aktivitas lalu pembagian Owner / Admin biasa (berlaku untuk semua route di bawah)
router.use(audit, ownerGate);
router.use(require('./adminAccounts'));
router.get('/whoami', (req, res) => res.json({ id: req.user.id, isOwner: !!req.user.isOwner }));

router.get('/users', wrap(async (req, res) => {
  const q = v.str(req.query.q, 'q', { max: 50, optional: true });
  const role = v.str(req.query.role, 'role', { optional: true, pattern: /^(user|host|admin)$/ });
  const status = v.str(req.query.status, 'status', { optional: true, pattern: /^(active|suspended|deleted)$/ });
  const params = [];
  const where = [];
  if (q) {
    params.push(`%${q.toLowerCase()}%`);
    const i = params.length;
    // ID dicocokkan persis (parameter terpisah dari pola LIKE)
    params.push(q);
    const j = params.length;
    where.push(`(u.username LIKE $${i} OR lower(u.display_name) LIKE $${i} OR u.email LIKE $${i} OR lower(u.google_email) LIKE $${i} OR u.id::text = $${j})`);
  }
  if (role) {
    params.push(role);
    where.push(`u.role = $${params.length}`);
  }
  if (status) {
    params.push(status);
    where.push(`u.status = $${params.length}`);
  }
  const { rows } = await db.query(
    `SELECT u.*, a.name AS agency_name,
            CASE WHEN u.last_device_id IS NULL THEN 0 ELSE
              (SELECT COUNT(DISTINCT e.user_id)::int FROM login_events e WHERE e.device_id = u.last_device_id AND e.user_id <> u.id) END AS device_others
     FROM users u LEFT JOIN agencies a ON a.id = u.agency_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY u.id DESC LIMIT 100`,
    params
  );
  res.json(rows.map((u) => ({
    ...publicUser(u, { self: true }),
    googleEmail: u.google_email || null,
    lastIp: u.last_ip, lastDeviceId: u.last_device_id, lastLoginAt: u.last_login_at, deviceOthers: u.device_others,
  })));
}));

// Riwayat login (IP & device ID) satu pengguna, plus akun lain yang pernah memakai perangkat/IP yang sama
router.get('/users/:id/logins', wrap(async (req, res) => {
  const id = v.id(req.params.id);
  const { rows } = await db.query(`SELECT ip, device_id, created_at FROM login_events WHERE user_id = $1 ORDER BY id DESC LIMIT 30`, [id]);
  const { rows: same } = await db.query(
    `SELECT DISTINCT u.id, u.username, u.display_name, u.status
     FROM login_events e JOIN users u ON u.id = e.user_id
     WHERE e.user_id <> $1 AND e.device_id IN (SELECT device_id FROM login_events WHERE user_id = $1 AND device_id IS NOT NULL)
     ORDER BY u.id DESC LIMIT 20`, [id]);
  res.json({
    logins: rows.map((r) => ({ ip: r.ip, deviceId: r.device_id, at: r.created_at })),
    sameDevice: same.map((u) => ({ id: Number(u.id), username: u.username, displayName: u.display_name, status: u.status })),
  });
}));

// Riwayat transaksi pengguna (koin) & penghasilan host (diamond): top up, gift, game, chat, bonus, penarikan
router.get('/users/:id/history', wrap(async (req, res) => {
  const id = v.id(req.params.id);
  const currency = req.query.currency === 'diamond' ? 'diamond' : 'coin';
  const group = String(req.query.group || '');
  if (group && !/^(topup|gift|game|chat|media|bonus|withdraw|admin|other)$/.test(group)) throw badRequest('Kelompok tidak dikenal');
  const days = v.int(req.query.days ?? 0, 'days', { min: 0, max: 3650 });
  const before = req.query.before ? v.id(req.query.before, 'before') : null;
  const u = (await db.query(`SELECT id, username, display_name, role, coins, diamonds FROM users WHERE id = $1`, [id])).rows[0];
  if (!u) throw notFound('Pengguna tidak ditemukan');
  const h = await require('../services/adminHistory').history(id, { currency, group, days, before });
  res.json({ user: { id: Number(u.id), username: u.username, displayName: u.display_name, role: u.role, coins: Number(u.coins), diamonds: Number(u.diamonds) }, ...h });
}));

// ----- Banner beranda -----
const banners = require('../services/banners');
const bannerFields = (b, optional) => ({
  title: v.str(b.title, 'Judul', { max: 80, optional: true }) || '',
  linkType: v.str(b.linkType ?? 'none', 'Jenis tautan', { pattern: /^(none|whatsapp|route|url)$/ }),
  linkValue: v.str(b.linkValue ?? '', 'Tautan', { max: 300, optional: true }) || '',
  sortOrder: v.int(b.sortOrder ?? 0, 'Urutan', { min: 0, max: 9999 }),
  active: b.active === undefined ? undefined : !!b.active,
});
function checkLink(f) {
  if (f.linkType === 'none') return '';
  if (!f.linkValue) throw badRequest('Isi tautan banner');
  if (f.linkType === 'whatsapp') {
    // nomor: 08xxx / 628xxx / +628xxx -> 628xxx
    let n = f.linkValue.replace(/[^0-9]/g, '');
    if (n.startsWith('0')) n = '62' + n.slice(1);
    if (n.length < 9 || n.length > 15) throw badRequest('Nomor WhatsApp tidak valid');
    return n;
  }
  if (f.linkType === 'route' && !/^\/[a-z0-9/_-]*$/i.test(f.linkValue)) throw badRequest('Halaman app harus diawali garis miring, mis. /topup');
  if (f.linkType === 'url' && !/^https:\/\//i.test(f.linkValue)) throw badRequest('Tautan web harus diawali https://');
  return f.linkValue;
}
const publicBaseOf = (req) => (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');

router.get('/banners', wrap(async (req, res) => {
  res.json(await banners.listAll(publicBaseOf(req)));
}));

router.post('/banners', wrap(async (req, res) => {
  const b = req.body || {};
  const f = bannerFields(b);
  const image = v.str(b.imageUrl, 'Gambar', { max: 500 });
  const link = checkLink(f);
  const { rows } = await db.query(
    `INSERT INTO banners (title, image_url, link_type, link_value, sort_order, active) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [f.title, image, f.linkType, link, f.sortOrder, f.active ?? true]
  );
  res.status(201).json(banners.map(rows[0], publicBaseOf(req)));
}));

router.patch('/banners/:id', wrap(async (req, res) => {
  const id = v.id(req.params.id);
  const b = req.body || {};
  const { rows: cur } = await db.query(`SELECT * FROM banners WHERE id = $1`, [id]);
  if (!cur.length) throw notFound('Banner tidak ditemukan');
  const f = bannerFields({ title: cur[0].title, linkType: cur[0].link_type, linkValue: cur[0].link_value, sortOrder: cur[0].sort_order, ...b });
  const link = checkLink(f);
  const image = b.imageUrl ? v.str(b.imageUrl, 'Gambar', { max: 500 }) : cur[0].image_url;
  const { rows } = await db.query(
    `UPDATE banners SET title = $2, image_url = $3, link_type = $4, link_value = $5, sort_order = $6, active = $7 WHERE id = $1 RETURNING *`,
    [id, f.title, image, f.linkType, link, f.sortOrder, f.active ?? cur[0].active]
  );
  if (image !== cur[0].image_url && !String(cur[0].image_url).startsWith('/uploads/seed-')) await require('../lib/storage').remove(cur[0].image_url);
  res.json(banners.map(rows[0], publicBaseOf(req)));
}));

router.delete('/banners/:id', wrap(async (req, res) => {
  const { rows } = await db.query(`DELETE FROM banners WHERE id = $1 RETURNING image_url`, [v.id(req.params.id)]);
  if (!rows.length) throw notFound('Banner tidak ditemukan');
  if (!String(rows[0].image_url).startsWith('/uploads/seed-')) await require('../lib/storage').remove(rows[0].image_url);
  res.json({ ok: true });
}));

// APK aplikasi untuk /amora.apk: info dan unggah manual (badan mentah, bukan multipart)
router.get('/apk', wrap(async (req, res) => {
  res.json({ apk: require('../services/apk').info(), deployEnabled: (process.env.APK_DEPLOY_TOKEN || '').length >= 24 });
}));
router.post('/apk', wrap(async (req, res) => {
  await require('./apk').receive(req, res, 'admin');
}));

// Unggah gambar (mis. gambar gift) -> URL
router.post('/upload', storage.single, wrap(async (req, res) => {
  const { url } = await storage.save(req);
  res.status(201).json({ url });
}));

// Setujui host yang masih pending langsung dari kartu pengguna (Owner & Admin biasa: moderasi).
// Bila ada verifikasi wajah yang menunggu, ikut disetujui (centang biru); tanpa verifikasi: tampil sebagai host tanpa centang biru.
router.post('/users/:id/approve-host', wrap(async (req, res) => {
  const userId = v.id(req.params.id);
  const out = await db.tx(async (client) => {
    const { rows } = await client.query(
      `UPDATE users SET host_status = 'approved', profile_completed = true, updated_at = now()
       WHERE id = $1 AND role = 'host' AND status <> 'deleted' AND host_status IS DISTINCT FROM 'approved' RETURNING id`,
      [userId]
    );
    if (!rows.length) throw notFound('Host pending tidak ditemukan');
    await client.query(`INSERT INTO host_profiles (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, [userId]);
    const vf = await client.query(
      `UPDATE verifications SET status = 'approved', reviewed_by = $2, reviewed_at = now() WHERE user_id = $1 AND status = 'pending' RETURNING id`,
      [userId, req.user.id]
    );
    if (vf.rows.length) await client.query(`UPDATE users SET verified = true WHERE id = $1`, [userId]);
    return { verified: vf.rows.length > 0 };
  });
  res.json({ ok: true, ...out });
}));

// Jadikan user sebagai host (atau kembalikan ke user)
router.patch('/users/:id/role', wrap(async (req, res) => {
  const userId = v.id(req.params.id);
  const role = v.str(req.body.role, 'role', { pattern: /^(user|host)$/ });
  const { rows } = await db.query(
    `UPDATE users SET role = $2, updated_at = now() WHERE id = $1 AND role <> 'admin' AND status <> 'deleted' RETURNING *`,
    [userId, role]
  );
  if (!rows.length) throw notFound('User tidak ditemukan');
  if (role === 'host') {
    // Dijadikan host langsung oleh admin: langsung disetujui & tampil
    await db.query(`UPDATE users SET host_status = 'approved', profile_completed = true WHERE id = $1`, [userId]);
    await db.query(`INSERT INTO host_profiles (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, [userId]);
  } else {
    await db.query(`UPDATE users SET host_status = NULL WHERE id = $1`, [userId]);
  }
  res.json(publicUser(rows[0], { self: true }));
}));

router.patch('/users/:id/status', wrap(async (req, res) => {
  const userId = v.id(req.params.id);
  const status = v.str(req.body.status, 'status', { pattern: /^(active|suspended)$/ });
  const { rows } = await db.query(
    `UPDATE users SET status = $2, updated_at = now() WHERE id = $1 AND role <> 'admin' AND status <> 'deleted' RETURNING *`,
    [userId, status]
  );
  if (!rows.length) throw notFound('User tidak ditemukan');
  if (status === 'suspended') await db.query(`DELETE FROM refresh_tokens WHERE user_id = $1`, [userId]);
  res.json(publicUser(rows[0], { self: true }));
}));

// Tambah/kurangi koin manual (top up sementara sebelum Google Play Billing di Job 5)
router.post('/users/:id/coins', wrap(async (req, res) => {
  const userId = v.id(req.params.id);
  const amount = v.int(req.body.amount, 'amount', { min: -1e12, max: 1e12 });
  if (amount === 0) throw badRequest('amount tidak boleh 0');
  const note = v.str(req.body.note, 'note', { max: 200, optional: true });
  let bonus = 0;
  let referralPaid = null;
  const balance = await db.tx(async (client) => {
    const { rows } = await client.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [userId]);
    if (!rows.length) throw notFound('User tidak ditemukan');
    // Bonus top up pertama (dihitung sebelum total top up bertambah); hanya bila diminta (formulir admin mengirim bonus: true secara bawaan)
    if (amount > 0 && req.body.bonus === true && (await membership.firstTopupEligible(client, userId))) {
      bonus = membership.firstTopupBonus(amount, await getSettings(client));
    }
    // Hadiah pengundang bila ini top up pertama teman yang diundang (dihitung sebelum total top up bertambah)
    if (amount > 0) referralPaid = await require('../services/referral').payReferrer(client, userId, amount, await getSettings(client));
    if (amount > 0) await membership.addTopup(client, userId, amount); // naikkan level/VIP (bonus tidak dihitung)
    let bal = amount > 0
      ? await wallet.creditCoins(client, userId, amount, 'admin_topup', { type: 'admin', id: req.user.id, note })
      : await wallet.debitCoins(client, userId, -amount, 'admin_adjust', { type: 'admin', id: req.user.id, note });
    if (bonus > 0) bal = await wallet.creditCoins(client, userId, bonus, 'first_topup_bonus', { type: 'admin', id: req.user.id, note: 'Bonus top up pertama' });
    return bal;
  });
  const b = await wallet.balances(db, userId);
  realtime.emitTo(userId, 'wallet:update', b);
  if (amount > 0) {
    await notify(userId, 'topup', 'Top up berhasil', `${amount.toLocaleString('id-ID')} koin sudah ditambahkan ke saldo kamu.` + (bonus > 0 ? ` Plus bonus top up pertama ${bonus.toLocaleString('id-ID')} koin!` : ''));
  }
  if (referralPaid) {
    realtime.emitTo(referralPaid.referrerId, 'wallet:update', await wallet.balances(db, referralPaid.referrerId));
    await notify(referralPaid.referrerId, 'topup', 'Hadiah undangan', `Temanmu top up pertama! ${referralPaid.coins.toLocaleString('id-ID')} koin hadiah sudah masuk ke saldo kamu.`);
  }
  res.json({ coins: balance, bonus });
}));

// Tambah/kurangi diamond host manual (koreksi, hadiah, kompensasi). Tidak dihitung sebagai pendapatan chat/gift,
// jadi tidak memicu komisi agency, gaji pokok, atau tugas. Catatan wajib; ada batas per transaksi.
const ADMIN_DIAMOND_MAX = 1000000;
router.post('/users/:id/diamonds', wrap(async (req, res) => {
  const userId = v.id(req.params.id);
  const amount = v.int(req.body.amount, 'amount', { min: -ADMIN_DIAMOND_MAX, max: ADMIN_DIAMOND_MAX });
  if (amount === 0) throw badRequest('Jumlah tidak boleh 0');
  const note = v.str(req.body.note, 'Catatan', { min: 3, max: 200 });
  const diamonds = await db.tx(async (client) => {
    const { rows } = await client.query(`SELECT id, role FROM users WHERE id = $1 FOR UPDATE`, [userId]);
    if (!rows.length) throw notFound('User tidak ditemukan');
    if (rows[0].role !== 'host') throw badRequest('Diamond hanya untuk akun host');
    try {
      if (amount > 0) await wallet.creditDiamonds(client, userId, amount, 'admin_diamond', { type: 'admin', id: req.user.id, note });
      else await wallet.debitDiamonds(client, userId, -amount, 'admin_diamond_adjust', { type: 'admin', id: req.user.id, note });
    } catch (e) {
      if (e.code === 'INSUFFICIENT_COINS') throw badRequest('Saldo diamond host tidak cukup untuk dikurangi');
      throw e;
    }
    return Number((await wallet.balances(client, userId)).diamonds);
  });
  realtime.emitTo(userId, 'wallet:update', await wallet.balances(db, userId));
  if (amount > 0) await notify(userId, 'topup', 'Diamond ditambahkan', `${amount.toLocaleString('id-ID')} diamond sudah ditambahkan ke saldo kamu.`);
  res.json({ diamonds });
}));

// Seller koin (khusus Owner): daftar, tambah/cabut, stok koin, riwayat transfer
const sellers = require('../services/seller');
router.get('/sellers', wrap(async (req, res) => res.json(await sellers.list())));
router.post('/sellers', wrap(async (req, res) => res.status(201).json(await sellers.setSeller(req.body && req.body.userId, true))));
router.delete('/sellers/:id', wrap(async (req, res) => res.json(await sellers.setSeller(req.params.id, false))));
router.post('/sellers/:id/stock', wrap(async (req, res) => {
  res.json(await sellers.adjustStock(req.user.id, req.params.id, req.body && req.body.amount, req.body && req.body.note));
}));
router.get('/seller-transfers', wrap(async (req, res) => res.json(await sellers.transfers(v.int(req.query.sellerId, 'sellerId', { min: 1, optional: true })))));

router.get('/diamond-log', wrap(async (req, res) => {
  const userId = v.int(req.query.userId, 'userId', { min: 1, optional: true });
  const params = [];
  let where = `l.currency = 'diamond' AND l.reason IN ('admin_diamond', 'admin_diamond_adjust')`;
  if (userId) {
    params.push(userId);
    where += ` AND l.user_id = $1`;
  }
  const { rows } = await db.query(
    `SELECT l.id, l.user_id, l.amount, l.balance_after, l.note, l.created_at, u.display_name, u.username, adm.username AS admin_username
     FROM ledger l JOIN users u ON u.id = l.user_id
     LEFT JOIN users adm ON adm.id = l.ref_id AND l.ref_type = 'admin'
     WHERE ${where} ORDER BY l.id DESC LIMIT 50`,
    params
  );
  res.json(rows.map((r) => ({ id: Number(r.id), userId: Number(r.user_id), displayName: r.display_name, username: r.username, amount: Number(r.amount), balanceAfter: Number(r.balance_after), note: r.note, admin: r.admin_username, createdAt: r.created_at })));
}));

// Bagikan hadiah peringkat mingguan sekarang (idempoten; default minggu lalu, atau weekStart = hari Senin YYYY-MM-DD)
router.post('/rank-rewards/run', wrap(async (req, res) => {
  const ws = req.body && req.body.weekStart ? v.str(req.body.weekStart, 'weekStart', { pattern: /^\d{4}-\d{2}-\d{2}$/ }) : null;
  res.json(await require('../services/weeklyRank').runLastWeek(ws));
}));

// Apakah pengguna ini berhak bonus top up pertama (untuk petunjuk di formulir top up)
router.get('/users/:id/first-topup', wrap(async (req, res) => {
  const st = await getSettings();
  res.json({ eligible: (await membership.firstTopupEligible(db, v.id(req.params.id))) && Number(st.first_topup_bonus_percent) > 0, percent: Number(st.first_topup_bonus_percent), max: Number(st.first_topup_bonus_max) });
}));

// Riwayat top up / penyesuaian koin oleh admin (terbaru dulu)
// Unggah video efek gift (MP4, maks 15 MB) -> URL
router.post('/upload-video', storage.singleVideo, wrap(async (req, res) => {
  const { name, url } = await storage.saveVideo(req);
  // layout=half|vap: video bermask -> dijadikan video berlatar hitam (untuk mode blend); lihat lib/alphaVideo.js
  const layout = req.query.layout;
  let alpha = null;
  if (layout) {
    const path = require('path');
    const av = require('../lib/alphaVideo');
    const s3m = require('../lib/s3media');
    const file = path.join(storage.UPLOAD_DIR, name);
    try {
      // Kiri/kanan 50:50 dan VAP: simpan juga salinan dua sisi untuk pemutar alpha di app (transparan murni)
      if (av.ALPHA_LAYOUTS.includes(layout)) {
        const aName = name.replace(/\.mp4$/, '.alpha.mp4');
        const alphaLayout = await av.alphaLayoutFor(file, layout).catch(() => null); // dibaca dari file asli (kotak vapc)
        if (alphaLayout && (await av.packAlpha(file, path.join(storage.UPLOAD_DIR, aName)))) {
          await s3m.putFile('uploads', aName, storage.UPLOAD_DIR);
          alpha = { alphaUrl: url.replace(/\.mp4$/, '.alpha.mp4'), alphaLayout };
        }
      }
      await av.convertAlpha(file, layout);
      await s3m.putFile('uploads', name, storage.UPLOAD_DIR); // versi hasil konversi menggantikan yang asli
    } catch (e) {
      await storage.remove(url);
      if (alpha) await storage.remove(alpha.alphaUrl);
      throw e;
    }
  }
  res.status(201).json({ url, ...(alpha || {}) });
}));

// Efek masuk room per tingkat VIP (1-5): video MP4 transparan yang diputar saat pengguna VIP masuk room
const fxList = (st) => Array.from({ length: 5 }, (_, i) => (st.vip_entry_fx && st.vip_entry_fx[i] && st.vip_entry_fx[i].url ? { url: st.vip_entry_fx[i].url, blend: !!st.vip_entry_fx[i].blend } : null));
router.get('/vip-effects', wrap(async (req, res) => {
  res.json(fxList(await getSettings()));
}));
router.put('/vip-effects/:vip', wrap(async (req, res) => {
  const vip = v.int(req.params.vip, 'VIP', { min: 1, max: 5 });
  const b = req.body || {};
  const url = b.url === '' || b.url === null ? null : v.str(b.url, 'Video', { max: 500 });
  // Alamat hasil unggahan panel: bisa absolut (https://domain/uploads/...) atau relatif (/uploads/...)
  if (url && !/^(https?:\/\/[^\s/]+)?\/uploads\/[\w.-]+$/.test(url)) throw badRequest('Video harus diunggah lewat panel');
  const list = fxList(await getSettings());
  const old = list[vip - 1];
  list[vip - 1] = url ? { url, blend: b.blend !== false } : null;
  await updateSettings({ vip_entry_fx: list });
  if (old && old.url && old.url !== url) await storage.remove(old.url).catch(() => {});
  res.json(list);
}));

// Unggah suara gift (maks 2 MB) -> URL
router.post('/upload-audio', storage.singleAudio, wrap(async (req, res) => {
  const { url } = await storage.saveAudio(req);
  res.status(201).json({ url });
}));

router.get('/coin-log', wrap(async (req, res) => {
  const userId = v.int(req.query.userId, 'userId', { min: 1, optional: true });
  const params = [];
  let where = `l.currency = 'coin' AND l.reason IN ('admin_topup', 'admin_adjust')`;
  if (userId) {
    params.push(userId);
    where += ` AND l.user_id = $1`;
  }
  const { rows } = await db.query(
    `SELECT l.id, l.user_id, l.amount, l.balance_after, l.reason, l.note, l.created_at,
            u.display_name, u.username, adm.username AS admin_username
     FROM ledger l
     JOIN users u ON u.id = l.user_id
     LEFT JOIN users adm ON adm.id = l.ref_id AND l.ref_type = 'admin'
     WHERE ${where} ORDER BY l.id DESC LIMIT 50`,
    params
  );
  res.json(rows.map((r) => ({
    id: Number(r.id),
    userId: Number(r.user_id),
    displayName: r.display_name,
    username: r.username,
    amount: Number(r.amount),
    balanceAfter: Number(r.balance_after),
    note: r.note,
    admin: r.admin_username,
    createdAt: r.created_at,
  })));
}));

const adminGift = (g) => ({ ...mapGift(g), luckyWeight: Number(g.lucky_weight) });
const jackpotSvc = require('../services/jackpot');

router.get('/gifts', wrap(async (req, res) => {
  const { rows } = await db.query(`SELECT * FROM gifts ORDER BY sort_order, price`);
  res.json(rows.map(adminGift));
}));

// Lucky Box: ringkasan peluang dan persen diamond host (untuk halaman Gift)
router.get('/jackpot', wrap(async (req, res) => {
  res.json({ ...(await jackpotSvc.stats()), poolState: await jackpotSvc.poolState(), bigToday: await jackpotSvc.bigToday() });
}));

// Isi atau kurangi saldo kolam hadiah Lucky Gift (modal awal kolam)
router.post('/jackpot/pool', wrap(async (req, res) => {
  res.json(await jackpotSvc.poolAdjust(req.body.amount));
}));

// Buat 6 gift Lucky bawaan (harga 50 - 1000) bila belum ada gift jackpot dengan harga itu
router.post('/jackpot/seed', wrap(async (req, res) => {
  const made = [];
  await db.tx(async (client) => {
    for (const price of [50, 100, 200, 300, 500, 1000]) {
      const ex = await client.query(`SELECT 1 FROM gifts WHERE jackpot AND price = $1`, [price]);
      if (ex.rowCount) continue;
      const { rows } = await client.query(
        `INSERT INTO gifts (name, price, icon, category, sort_order, jackpot) VALUES ($1, $2, '🍀', 'normal', $3, true) RETURNING id`,
        [`Lucky ${price}`, price, 900 + price / 10]
      );
      made.push(Number(rows[0].id));
    }
    await jackpotSvc.assertSafe(client, await getSettings(client));
  });
  res.json({ created: made.length });
}));

router.get('/lucky', wrap(async (req, res) => {
  res.json(await require('../services/lucky').stats());
}));

function giftFields(b, optional) {
  return {
    name: v.str(b.name, 'Nama gift', { max: 50, optional }),
    price: v.int(b.price, 'Harga', { min: 1, max: 1e9, optional }),
    icon: v.str(b.icon, 'Ikon', { max: 16, optional: true }),
    // String kosong = hapus (null); tidak dikirim = tidak diubah
    image_url: b.imageUrl === '' ? null : v.str(b.imageUrl, 'Gambar', { max: 500, optional: true }),
    animation_url: b.animationUrl === '' ? null : v.str(b.animationUrl, 'Animasi', { max: 500, optional: true }),
    sound_url: b.soundUrl === '' ? null : v.str(b.soundUrl, 'Suara', { max: 500, optional: true }),
    category: v.str(b.category, 'Kategori', { max: 20, optional: true }),
    sort_order: v.int(b.sortOrder, 'Urutan', { optional: true }),
    active: v.bool(b.active, 'Aktif', { optional: true }),
    animation_blend: v.bool(b.animationBlend, 'Mode transparan', { optional: true }),
    animation_alpha_url: b.animationAlphaUrl === '' ? null : v.str(b.animationAlphaUrl, 'Video alpha', { max: 500, optional: true }),
    animation_alpha_layout: b.animationAlphaLayout === '' ? null : v.str(b.animationAlphaLayout, 'Tata letak alpha', { max: 80, optional: true, pattern: /^(half|half-r|vap:[01]\.\d{4}(,[01]\.\d{4}){7})$/ }),
    host_multiplier: v.int(b.hostMultiplier, 'Pengali host', { min: 1, max: 5, optional: true }),
    lucky_weight: v.num(b.luckyWeight, 'Peluang Lucky Box', { min: 0, max: 1e9, optional: true }),
    jackpot: v.bool(b.jackpot, 'Lucky Gift', { optional: true }),
    vip_min: v.int(b.vipMin, 'VIP minimum', { min: 0, max: 5, optional: true }),
  };
}

router.post('/gifts', wrap(async (req, res) => {
  const f = giftFields(req.body || {}, false);
  const rows = await db.tx(async (client) => {
    let out;
    await economy.guard(client, {}, async () => {
      out = (await client.query(
    `INSERT INTO gifts (name, price, image_url, animation_url, sound_url, category, sort_order, active, icon, animation_blend, host_multiplier, jackpot, vip_min, animation_alpha_url, animation_alpha_layout)
     VALUES ($1, $2, $3, $4, $5, COALESCE($6, 'normal'), COALESCE($7, 0), COALESCE($8, true), $9, COALESCE($10, false), COALESCE($11, 1), COALESCE($12, false), COALESCE($13, 0), $14, $15) RETURNING *`,
    [f.name, f.price, f.image_url, f.animation_url, f.sound_url, f.category, f.sort_order, f.active, f.icon, f.animation_blend, f.host_multiplier, f.jackpot, f.vip_min, f.animation_alpha_url, f.animation_alpha_layout]
      )).rows;
      if (f.jackpot) await jackpotSvc.assertSafe(client, await getSettings(client));
    });
    return out;
  });
  res.status(201).json(adminGift(rows[0]));
}));

// Hapus gift. Gift yang belum pernah dipakai dihapus penuh (beserta file gambar/video/suaranya);
// yang sudah punya riwayat (pesan, kirim live, tiket, Lucky) tidak bisa dihapus tanpa merusak riwayat, jadi dinonaktifkan saja.
router.delete('/gifts/:id', wrap(async (req, res) => {
  const id = v.id(req.params.id);
  let mode = 'deleted';
  let gift = null;
  await db.tx(async (client) => {
    await economy.guard(client, {}, async () => {
      const { rows } = await client.query(`SELECT * FROM gifts WHERE id = $1 FOR UPDATE`, [id]);
      if (!rows.length) throw notFound('Gift tidak ditemukan');
      gift = rows[0];
      await client.query('SAVEPOINT del');
      try {
        await client.query(`DELETE FROM gifts WHERE id = $1`, [id]);
      } catch (e) {
        if (e.code !== '23503') throw e; // masih dipakai tabel lain
        await client.query('ROLLBACK TO SAVEPOINT del');
        await client.query(`UPDATE gifts SET active = false WHERE id = $1`, [id]);
        mode = 'deactivated';
      }
      // Pengaman Lucky Box / Lucky Gift: gift yang hilang dari undian tidak boleh membuat pembagian host melebihi batas
      const st = await require('../services/lucky').stats(client);
      if (st.status === 'blocked') throw badRequest(`Ditolak: rata-rata diamond host ${st.hostPercent}% dari harga kotak, melebihi batas ${st.maxPercent}%`);
      await jackpotSvc.assertSafe(client, await getSettings(client));
    });
  });
  if (mode === 'deleted') for (const u of [gift.image_url, gift.animation_url, gift.sound_url, gift.animation_alpha_url]) if (u) await storage.remove(u);
  res.json({ ok: true, mode });
}));

router.patch('/gifts/:id', wrap(async (req, res) => {
  const f = giftFields(req.body || {}, true);
  const sets = [];
  const params = [v.id(req.params.id)];
  for (const [col, val] of Object.entries(f)) {
    if (val === undefined) continue;
    params.push(val);
    sets.push(col + ' = $' + params.length);
  }
  if (!sets.length) throw badRequest('Tidak ada yang diubah');
  const rows = await db.tx(async (client) => {
    let out;
    await economy.guard(client, {}, async () => {
      out = (await client.query(`UPDATE gifts SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, params)).rows;
      // Pengaman Lucky Box: tolak perubahan yang membuat persen diamond host melebihi batas
      if (out.length && (f.lucky_weight !== undefined || f.active !== undefined || f.price !== undefined || f.host_multiplier !== undefined)) {
        const st = await require('../services/lucky').stats(client);
        if (st.status === 'blocked') throw badRequest(`Pengaturan ditolak: rata-rata diamond host ${st.hostPercent}% dari harga kotak, melebihi batas ${st.maxPercent}%`);
      }
      if (out.length && (f.jackpot !== undefined || f.active !== undefined || f.price !== undefined)) await jackpotSvc.assertSafe(client, await getSettings(client));
    });
    return out;
  });
  if (!rows.length) throw notFound('Gift tidak ditemukan');
  res.json(adminGift(rows[0]));
}));

router.get('/settings', wrap(async (req, res) => {
  const all = await getSettings();
  if (req.user.isOwner) {
    const pay = require('../services/payments');
    // Kunci pembayaran yang terpasang di server (hanya ya/tidak, isinya tidak pernah dikirim)
    return res.json({ ...all, _gateways: { midtrans: pay.configured(), doku: pay.dokuConfigured(), dokuSandbox: require('../config').dokuSandbox } });
  }
  res.json(Object.fromEntries(STAFF_SETTINGS_READ.filter((k) => k in all).map((k) => [k, all[k]])));
}));

router.patch('/settings', wrap(async (req, res) => {
  const b = req.body || {};
  if (!req.user.isOwner && Object.keys(b).some((k) => !STAFF_SETTINGS_WRITE.includes(k))) {
    throw forbidden('Pengaturan ini hanya untuk Owner', 'OWNER_ONLY');
  }
  if (b.host_share !== undefined) {
    const share = Number(b.host_share);
    if (!(share >= 0 && share <= 1)) throw badRequest('host_share harus 0 sampai 1');
  }
  for (const [k, count, label] of [['level_thresholds', 11, 'Batas level (Level 0 sampai 10)'], ['host_level_thresholds', 11, 'Batas level host (Level 0 sampai 10)'], ['vip_thresholds', 5, 'Batas VIP (VIP 1 sampai 5)']]) {
    if (b[k] === undefined) continue;
    const list = membership.parseList(b[k], null);
    if (!list || list.length !== count) throw badRequest(`${label}: isi ${count} angka dipisah koma`);
    if (list.some((n, i) => i > 0 && n <= list[i - 1])) throw badRequest(`${label}: angka harus makin besar`);
    if ((k === 'level_thresholds' || k === 'host_level_thresholds') && list[0] !== 0) throw badRequest('Level 0 harus dimulai dari 0');
    b[k] = list.map(Math.round);
  }
  if (b.checkin_rewards !== undefined) b.checkin_rewards = require('../services/checkin').parseRewardList(b.checkin_rewards);
  for (const k of ['host_media_price_max', 'host_media_per_day', 'host_video_max_seconds']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  if (b.vip_media_per_day !== undefined) b.vip_media_per_day = Math.round(Number(b.vip_media_per_day));
  if (b.free_cards_per_day !== undefined) b.free_cards_per_day = Math.round(Number(b.free_cards_per_day));
  if (b.free_card_host_diamonds !== undefined) b.free_card_host_diamonds = Math.round(Number(b.free_card_host_diamonds));
  if (b.gift_host_share !== undefined) {
    const share = Number(b.gift_host_share);
    if (!(share >= 0 && share <= 1)) throw badRequest('gift_host_share harus 0 sampai 1');
  }
  const whole = (k, label, min, max) => {
    if (b[k] === undefined) return;
    const n = Number(b[k]);
    if (!Number.isFinite(n) || n < min || n > max) throw badRequest(`${label} harus antara ${min} dan ${max}`);
  };
  whole('coin_price_idr', 'Harga jual 1 koin (Rupiah)', 0.01, 100000);
  whole('withdraw_diamonds_per_usd', 'Diamond per 1 USD', 1, 1e7);
  whole('withdraw_usd_idr', 'Kurs Rupiah per 1 USD', 1000, 100000);
  whole('withdraw_min_diamonds', 'Minimal penarikan', 1, 1e9);
  whole('free_cards_per_day', 'Kartu gratis per hari', 0, 100);
  whole('vip_media_per_day', 'Foto/video per hari', 0, 1000);
  whole('host_media_price_max', 'Harga maksimum foto/video privat', 0, 1e7);
  whole('host_media_per_day', 'Foto/video privat host per hari', 0, 1000);
  whole('host_video_max_seconds', 'Video privat maksimum (detik)', 10, 3600);
  whole('free_card_host_diamonds', 'Diamond host per pesan gratis', 0, 1000);
  for (const [k, label] of [['task_reward_moment', 'Hadiah tugas momen'], ['task_reward_photos', 'Hadiah tugas foto'], ['task_reward_checkin', 'Hadiah tugas check-in host'], ['task_reward_like', 'Hadiah tugas sukai']]) whole(k, label, 0, 10000);
  whole('task_like_target', 'Target sukai per hari', 1, 500);
  whole('salary_require_live', 'Gaji pokok wajib live', 0, 1);
  whole('lucky_box_price', 'Harga Lucky Box (koin)', 1, 1e7);
  whole('lucky_daily_limit', 'Batas bukaan Lucky Box per hari', 0, 100000);
  whole('lucky_warn_percent', 'Batas peringatan persen host Lucky Box', 1, 100);
  whole('lucky_max_percent', 'Batas maksimum persen host Lucky Box', 1, 100);
  for (const k of ['lucky_box_price', 'lucky_daily_limit', 'lucky_warn_percent', 'lucky_max_percent']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  for (const type of ['senders', 'hosts']) {
    for (let rank = 1; rank <= 3; rank++) {
      const k = `weekly_rank_${type}_${rank}`;
      if (b[k] !== undefined) {
        const text = String(b[k]).trim();
        if (text) require('../services/weeklyRank').parseTokens(text, type);
        b[k] = text;
      }
    }
  }
  whole('weekly_rank_enabled', 'Hadiah peringkat mingguan aktif', 0, 1);
  whole('weekly_rank_min_senders', 'Skor minimal pengirim gift', 0, 1e12);
  whole('weekly_rank_min_hosts', 'Skor minimal host', 0, 1e12);
  for (const k of ['weekly_rank_enabled', 'weekly_rank_min_senders', 'weekly_rank_min_hosts']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  whole('referral_reward_referee', 'Hadiah kode undangan: teman baru (koin)', 0, 1e7);
  whole('referral_reward_referrer', 'Hadiah kode undangan: pengundang (koin)', 0, 1e7);
  whole('referral_min_topup', 'Kode undangan: minimal top up teman (koin)', 0, 1e9);
  whole('referral_max_rewards', 'Kode undangan: maksimal hadiah per pengundang', 0, 100000);
  whole('referral_redeem_days', 'Kode undangan: batas hari memakai kode', 0, 365);
  for (const k of ['referral_reward_referee', 'referral_reward_referrer', 'referral_min_topup', 'referral_max_rewards', 'referral_redeem_days']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  whole('first_topup_bonus_percent', 'Bonus top up pertama (%)', 0, 200);
  whole('topup_gateway', 'Pembayaran top up', 0, 2);
  whole('first_topup_bonus_max', 'Bonus top up pertama maksimal (koin)', 0, 1e9);
  for (const k of ['first_topup_bonus_percent', 'first_topup_bonus_max', 'topup_gateway']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  whole('ticket_min_price', 'Harga tiket minimal', 1, 1e9);
  whole('ticket_max_price', 'Harga tiket maksimal', 1, 1e9);
  if (b.ticket_min_price !== undefined && b.ticket_max_price !== undefined && Number(b.ticket_min_price) > Number(b.ticket_max_price)) throw badRequest('Harga tiket minimal tidak boleh lebih besar dari maksimal');
  for (const k of ['ticket_min_price', 'ticket_max_price']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  whole('live_note_minutes', 'Pengumuman host: hilang otomatis (menit)', 0, 1440);
  if (b.live_note_minutes !== undefined) b.live_note_minutes = Math.round(Number(b.live_note_minutes));
  whole('live_notify_max', 'Notifikasi live: maksimal penerima', 0, 100000);
  whole('live_notify_cooldown_min', 'Notifikasi live: jeda (menit)', 0, 1440);
  for (const k of ['live_notify_max', 'live_notify_cooldown_min']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  whole('game_min_level', 'Semua game: level minimal', 0, 10);
  if (b.game_min_level !== undefined) b.game_min_level = Math.round(Number(b.game_min_level));
  whole('park_enabled', 'Game Taman: aktif', 0, 1);
  whole('park_bet_seconds', 'Game Taman: lama taruhan (detik)', 10, 120);
  whole('park_max_bet_round', 'Game Taman: batas taruhan per ronde (koin)', 500, 1e9);
  whole('gem_enabled', 'Lucky Gem: aktif', 0, 1);
  whole('gem_max_win', 'Lucky Gem: kemenangan maksimal per putaran (koin)', 1000, 1e10);
  whole('gem_win_notify_min', 'Lucky Gem: pengumuman kemenangan (koin)', 0, 1e10);
  for (const k of ['gem_enabled', 'gem_max_win', 'gem_win_notify_min']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  whole('slots_enabled', 'Slot 77: aktif', 0, 1);
  whole('slots_max_win', 'Slot 77: kemenangan maksimal per putaran (koin)', 1000, 1e10);
  whole('slots_win_notify_min', 'Slot 77: pengumuman kemenangan (koin)', 0, 1e10);
  for (const k of ['slots_enabled', 'slots_max_win', 'slots_win_notify_min']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  whole('candy_enabled', 'Sweet Candy: aktif', 0, 1);
  whole('candy_max_win', 'Sweet Candy: kemenangan maksimal per ronde (koin)', 1000, 1e10);
  whole('candy_win_notify_min', 'Sweet Candy: pengumuman kemenangan (koin)', 0, 1e10);
  for (const k of ['candy_enabled', 'candy_max_win', 'candy_win_notify_min']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  whole('game_luck_enabled', 'Hari wangi/bau: aktif', 0, 1);
  whole('game_luck_days', 'Jumlah hari wangi per minggu', 0, 7);
  whole('game_luck_good_rtp', 'Hari wangi: batas kemenangan', 0, 3);
  whole('game_luck_good_rolls', 'Hari wangi: kesempatan ulang', 0, 5);
  whole('game_luck_good_max_profit', 'Hari wangi: untung maksimal per hari', 0, 1e10);
  whole('game_luck_bad_rtp', 'Hari bau: batas kemenangan', 0, 2);
  whole('game_luck_bad_chance', 'Hari bau: peluang diundi ulang', 0, 1);
  for (const k of ['game_luck_enabled', 'game_luck_days', 'game_luck_good_rolls', 'game_luck_good_max_profit']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  whole('park_win_notify_min', 'Game Taman: pengumuman kemenangan (koin)', 0, 1e10);
  whole('park_max_exposure', 'Game Taman: batas pembayaran per slot (koin)', 10000, 1e10);
  whole('park_max_slots', 'Game Taman: maksimal gambar per ronde', 1, 8);
  for (const k of ['park_enabled', 'park_bet_seconds', 'park_max_bet_round', 'park_max_exposure', 'park_win_notify_min', 'park_max_slots']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  whole('luck_enabled', 'Luck 77: aktif', 0, 1);
  whole('luck_bet_seconds', 'Luck 77: lama taruhan (detik)', 10, 120);
  whole('luck_max_bet_round', 'Luck 77: batas taruhan per ronde (koin)', 500, 1e9);
  whole('luck_win_notify_min', 'Luck 77: pengumuman kemenangan (koin)', 0, 1e10);
  whole('luck_max_exposure', 'Luck 77: batas pembayaran per kotak (koin)', 10000, 1e10);
  for (const k of ['luck_enabled', 'luck_bet_seconds', 'luck_max_bet_round', 'luck_max_exposure', 'luck_win_notify_min']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  whole('patti_enabled', 'Teen Patti: aktif', 0, 1);
  whole('patti_bet_seconds', 'Teen Patti: lama taruhan (detik)', 10, 120);
  whole('patti_max_bet_round', 'Teen Patti: batas taruhan per ronde (koin)', 500, 1e9);
  whole('patti_win_notify_min', 'Teen Patti: pengumuman kemenangan (koin)', 0, 1e10);
  whole('patti_max_exposure', 'Teen Patti: batas pembayaran per tangan (koin)', 10000, 1e10);
  for (const k of ['patti_enabled', 'patti_bet_seconds', 'patti_max_bet_round', 'patti_max_exposure', 'patti_win_notify_min']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  whole('announce_gift_min', 'Pengumuman gift besar (koin)', 0, 1e10);
  whole('announce_lucky_min', 'Pengumuman menang Lucky (koin)', 0, 1e10);
  whole('beauty_gpupixel', 'Mesin beauty kamera host', 0, 2);
  // Hanya dua pilihan: 0 = Agora (bawaan), 1 = Nosmai. Nilai lama 2 (Nosmai) disamakan menjadi 1.
  if (b.beauty_gpupixel !== undefined) b.beauty_gpupixel = Number(b.beauty_gpupixel) >= 1 ? 1 : 0;
  whole('live_bots', 'Penonton bot per room live', 0, 50);
  whole('livekit_auto', 'LiveKit otomatis', 0, 1);
  if (b.livekit_auto !== undefined) b.livekit_auto = Number(b.livekit_auto) >= 1 ? 1 : 0;
  whole('lucky_chat_min', 'Kemenangan Lucky di obrolan (koin)', 0, 1e10);
  whole('lucky_ticker_min', 'Kemenangan Lucky di pil sementara (koin)', 0, 1e10);
  for (const k of ['announce_gift_min', 'announce_lucky_min', 'lucky_chat_min', 'lucky_ticker_min']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  whole('jackpot_host_share', 'Bagian host Lucky Gift', 0, 1);
  whole('sub_agency_rate', 'Bagian agency induk dari komisi sub-agency', 0, 0.5);
  whole('jackpot_max_win', 'Batas kemenangan Lucky Gift per undian', 0, 1e9);
  whole('jackpot_pity', 'Jaminan menang Lucky Gift', 0, 100000);
  whole('jackpot_rtp_max', 'RTP maksimal Lucky Gift (%)', 1, 99);
  whole('jackpot_worst_max', 'Batas bagian host kasus terburuk (%)', 1, 100);
  whole('jackpot_daily_spend_limit', 'Batas belanja Lucky Gift per hari', 0, 1e10);
  whole('jackpot_pool_enabled', 'Kolam hadiah Lucky Gift', 0, 1);
  whole('jackpot_pool_percent', 'Persen kiriman yang masuk kolam', 1, 99);
  whole('jackpot_pool_hot', 'Saldo kolam untuk peluang naik', 0, 1e12);
  whole('jackpot_pool_boost', 'Pengali peluang saat kolam penuh (%)', 100, 1000);
  whole('jackpot_luck_enabled', 'Lucky Gift hari wangi/bau: aktif', 0, 1);
  whole('jackpot_luck_good', 'Lucky Gift: peluang di hari wangi (%)', 0, 1000);
  whole('jackpot_luck_bad', 'Lucky Gift: peluang di hari bau (%)', 0, 1000);
  whole('jackpot_big_enabled', 'Jatah menang besar: aktif', 0, 1);
  whole('jackpot_big_mult', 'Jatah menang besar: pengali', 2, 10000);
  whole('jackpot_big_daily', 'Jatah menang besar: berapa kali per hari', 0, 1000);
  whole('jackpot_big_per_user', 'Jatah menang besar: maks per pengguna per hari', 0, 1000);
  whole('jackpot_big_min_price', 'Jatah menang besar: harga gift minimal', 0, 1e9);
  whole('jackpot_big_price_ref', 'Jatah menang besar: harga acuan', 0, 1e9);
  whole('jackpot_big_max_win', 'Jatah menang besar: batas koin', 0, 1e12);
  for (const k of ['jackpot_big_enabled', 'jackpot_big_mult', 'jackpot_big_daily', 'jackpot_big_per_user', 'jackpot_big_min_price', 'jackpot_big_price_ref', 'jackpot_big_max_win']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  for (const k of ['jackpot_luck_enabled', 'jackpot_luck_good', 'jackpot_luck_bad']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  whole('jackpot_room_enabled', 'Kolam per room', 0, 1);
  whole('jackpot_room_global_share', 'Persen isi kolam ke kolam global', 0, 100);
  whole('jackpot_room_seed', 'Modal awal room baru', 0, 1e9);
  whole('jackpot_room_seed_daily', 'Batas modal awal per hari', 0, 1e10);
  whole('jackpot_room_new_minutes', 'Menit wangi room baru', 0, 1440);
  whole('jackpot_room_new_boost', 'Pengali peluang room baru (%)', 100, 1000);
  whole('jackpot_room_hot', 'Saldo room untuk peluang naik', 0, 1e12);
  for (const k of ['jackpot_room_enabled', 'jackpot_room_global_share', 'jackpot_room_seed', 'jackpot_room_seed_daily', 'jackpot_room_new_minutes', 'jackpot_room_new_boost', 'jackpot_room_hot']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  for (const k of ['jackpot_pool_enabled', 'jackpot_pool_percent', 'jackpot_pool_hot', 'jackpot_pool_boost']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  for (const k of ['jackpot_max_win', 'jackpot_pity', 'jackpot_rtp_max', 'jackpot_worst_max', 'jackpot_daily_spend_limit']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  if (b.jackpot_table !== undefined) b.jackpot_table = jackpotSvc.tableOf({ jackpot_table: jackpotSvc.parseTable(b.jackpot_table).map((t) => [t.mult, t.chance]) }).map((t) => [t.mult, t.chance]);
  if (Object.keys(b).some((k) => k.startsWith('jackpot_') || k === 'game_luck_days')) {
    await jackpotSvc.assertSafe(db, { ...(await getSettings()), ...b });
  }
  whole('top_host_count', 'Jumlah host teratas berkilau', 0, 10);
  if (b.top_host_count !== undefined) b.top_host_count = Math.round(Number(b.top_host_count));
  whole('live_max_minutes', 'Batas durasi sekali siaran (menit)', 0, 1440);
  if (b.live_max_minutes !== undefined) b.live_max_minutes = Math.round(Number(b.live_max_minutes));
  whole('host_hot_count', 'Jumlah host berlabel HOT', 0, 30);
  whole('host_hot_min_views', 'Minimal pengunjung untuk label HOT', 1, 1000);
  whole('host_new_days', 'Lama label NEW (hari)', 0, 90);
  for (const k of ['host_hot_count', 'host_hot_min_views', 'host_new_days']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  whole('pk_minutes', 'Durasi PK (menit)', 1, 30);
  whole('pk_invite_seconds', 'Waktu menjawab undangan PK (detik)', 10, 120);
  whole('pk_reward_hours', 'Lama bingkai Juara PK (jam)', 0, 720);
  whole('pk_user_daily_limit', 'Batas gift PK per pengguna per hari (koin)', 0, 100000000);
  if (b.pk_enabled !== undefined) b.pk_enabled = b.pk_enabled ? 1 : 0;
  for (const k of ['pk_minutes', 'pk_invite_seconds', 'pk_user_daily_limit', 'pk_reward_hours']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  delete b.pk_assets; // diubah lewat unggahan gambar (/pk/assets/:slot)
  whole('presence_check_minutes', 'Cek kehadiran host (menit)', 0, 60);
  whole('snapshot_keep_days', 'Lama simpan foto bukti (hari)', 1, 90);
  for (const k of ['presence_check_minutes', 'snapshot_keep_days']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  if (b.salary_require_live !== undefined) b.salary_require_live = Math.round(Number(b.salary_require_live));
  for (const [k, label] of [['utask_reward_avatar', 'Hadiah tugas pengguna: unggah avatar'], ['utask_reward_match', 'Hadiah tugas pengguna: cocokkan 3 kali (pemula)'], ['utask_reward_follow', 'Hadiah tugas pengguna: ikuti 3 host'], ['utask_reward_topup', 'Hadiah tugas pengguna: isi ulang pertama'], ['utask_reward_vip', 'Hadiah tugas pengguna: jadi VIP'], ['utask_reward_beginner_all', 'Hadiah tugas pengguna: semua tugas pemula'], ['utask_reward_checkin', 'Hadiah tugas pengguna: check-in harian'], ['utask_reward_match_day', 'Hadiah tugas pengguna: cocokkan 10 kali per hari'], ['utask_reward_chat', 'Hadiah tugas pengguna: chat 3 teman baru per hari'], ['utask_reward_gift', 'Hadiah tugas pengguna: berikan 1 hadiah per hari'], ['utask_reward_momlike', 'Hadiah tugas pengguna: sukai 3 momen per hari'], ['utask_reward_daily_all', 'Hadiah tugas pengguna: semua tugas harian']]) whole(k, label, 0, 100000);
  for (const k of ['utask_reward_avatar', 'utask_reward_match', 'utask_reward_follow', 'utask_reward_topup', 'utask_reward_vip', 'utask_reward_beginner_all', 'utask_reward_checkin', 'utask_reward_match_day', 'utask_reward_chat', 'utask_reward_gift', 'utask_reward_momlike', 'utask_reward_daily_all']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  for (const k of ['task_reward_moment', 'task_reward_photos', 'task_reward_checkin', 'task_reward_like', 'task_like_target']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  whole('infra_agora_rp_per_min', 'Biaya Agora per orang per menit (Rp)', 0, 100000);
  whole('infra_avg_viewers', 'Rata-rata penonton per host saat live', 0, 100000);
  whole('infra_server_rp_month', 'Biaya server per bulan (Rp)', 0, 1e10);
  for (const k of ['infra_agora_rp_per_min', 'infra_avg_viewers', 'infra_server_rp_month']) if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  whole('withdraw_fee_percent', 'Biaya penarikan (%)', 0, 50);
  whole('withdraw_usdt_fee_usd', 'Biaya jaringan USDT (USD)', 0, 50);
  for (const k of ['withdraw_diamonds_per_usd', 'withdraw_usd_idr', 'withdraw_min_diamonds']) {
    if (b[k] !== undefined) b[k] = Math.round(Number(b[k]));
  }
  if (b.topup_contact !== undefined) {
    let digits = String(b.topup_contact).replace(/\D/g, '');
    if (digits.startsWith('0')) digits = `62${digits.slice(1)}`; // 08xx -> 628xx
    if (digits && (digits.length < 8 || digits.length > 15)) throw badRequest('Nomor WhatsApp tidak valid (sertakan kode negara)');
    b.topup_contact = digits;
  }
  if (b.app_download_url !== undefined) {
    const u = String(b.app_download_url || '').trim();
    if (u && (u.length > 300 || !/^https:\/\/[^\s"'<>]+$/i.test(u))) throw badRequest('Tautan unduh harus diawali https:// dan tanpa spasi (maks 300 karakter)');
    b.app_download_url = u;
  }
  if (b.topup_note !== undefined) {
    if (typeof b.topup_note !== 'string' || b.topup_note.length > 500) throw badRequest('Catatan pembayaran maksimal 500 karakter');
    b.topup_note = b.topup_note.trim();
  }
  // Tolak pengaturan yang membuat app rugi (harga, bagian host, nilai diamond)
  await economy.guard(db, { settings: b });
  res.json(await updateSettings(b));
}));

// Ringkasan untuk dashboard admin
router.get('/stats', wrap(async (req, res) => {
  const { rows: earnings } = await db.query(
    `SELECT source, COALESCE(SUM(amount), 0) AS total FROM platform_earnings GROUP BY source`
  );
  const { rows: users } = await db.query(`SELECT role, COUNT(*) AS n FROM users GROUP BY role`);
  const { rows: held } = await db.query(
    `SELECT COALESCE(SUM(price), 0) AS held FROM messages WHERE payment_status = 'held'`
  );
  const { rows: extra } = await db.query(
    `SELECT
       (SELECT COUNT(*) FROM verifications WHERE status = 'pending')::int AS pending_verifications,
       (SELECT COUNT(*) FROM user_photos WHERE status = 'pending')::int AS pending_photos,
       (SELECT COUNT(*) FROM users WHERE pending_avatar_url IS NOT NULL)::int AS pending_avatars,
       (SELECT COUNT(*) FROM reports WHERE status = 'pending')::int AS pending_reports,
       (SELECT COUNT(*) FROM moments WHERE status = 'pending')::int AS pending_moments,
       (SELECT COUNT(*) FROM feedback WHERE status = 'open')::int AS pending_feedback,
       ((SELECT COUNT(*) FROM withdrawals WHERE status = 'pending') + (SELECT COUNT(*) FROM agency_withdrawals WHERE status = 'pending'))::int AS pending_withdrawals,
       ((SELECT COALESCE(SUM(net), 0) FROM withdrawals WHERE status = 'pending' AND currency = 'IDR') + (SELECT COALESCE(SUM(net), 0) FROM agency_withdrawals WHERE status = 'pending' AND currency = 'IDR'))::bigint AS pending_withdraw_idr,
       ((SELECT COALESCE(SUM(net), 0) FROM withdrawals WHERE status = 'pending' AND currency = 'USD') + (SELECT COALESCE(SUM(net), 0) FROM agency_withdrawals WHERE status = 'pending' AND currency = 'USD'))::bigint AS pending_withdraw_usd_cents,
       (SELECT COUNT(*) FROM users WHERE created_at > now() - interval '24 hours')::int AS new_users_24h,
       (SELECT COUNT(*) FROM messages WHERE type = 'text' AND created_at > now() - interval '24 hours')::int AS messages_24h,
       (SELECT COALESCE(SUM(price), 0) FROM messages WHERE type = 'gift' AND created_at > now() - interval '24 hours')::bigint AS gifts_24h,
       (SELECT COALESCE(SUM(coins), 0) FROM users)::bigint AS coins_total,
       (SELECT COUNT(*) FROM agencies WHERE active)::int AS agencies`
  );
  const x = extra[0];
  const owner = !!req.user.isOwner;
  res.json({
    restricted: !owner, // admin biasa tidak melihat angka uang
    platformEarnings: owner ? Object.fromEntries(earnings.map((r) => [r.source, Number(r.total)])) : {},
    users: Object.fromEntries(users.map((r) => [r.role, Number(r.n)])),
    heldCoins: owner ? Number(held[0].held) : 0,
    pending: {
      verifications: x.pending_verifications,
      photos: x.pending_photos,
      avatars: x.pending_avatars,
      reports: x.pending_reports,
      moments: x.pending_moments,
      feedback: x.pending_feedback,
      withdrawals: owner ? x.pending_withdrawals : 0,
    },
    pendingWithdrawIdr: owner ? Number(x.pending_withdraw_idr) : 0,
    pendingWithdrawUsdCents: owner ? Number(x.pending_withdraw_usd_cents) : 0,
    newUsers24h: x.new_users_24h,
    messages24h: x.messages_24h,
    gifts24h: owner ? Number(x.gifts_24h) : 0,
    coinsInWallets: owner ? Number(x.coins_total) : 0,
    onlineNow: realtime.onlineUserIds().length,
    agencies: x.agencies,
  });
}));

// ---------------------------------------------------------------------------
// Laporan pengguna
// ---------------------------------------------------------------------------
router.get('/reports', wrap(async (req, res) => {
  const status = v.str(req.query.status ?? 'pending', 'status', { pattern: /^(pending|resolved|dismissed)$/ });
  const { rows } = await db.query(
    `SELECT r.*,
            rp.username AS reporter_username, rp.display_name AS reporter_name, rp.avatar_url AS reporter_avatar,
            t.username AS target_username, t.display_name AS target_name, t.avatar_url AS target_avatar,
            t.role AS target_role, t.status AS target_status,
            (SELECT COUNT(*) FROM reports x WHERE x.target_id = r.target_id)::int AS target_total,
            (SELECT COUNT(DISTINCT x.reporter_id) FROM reports x WHERE x.target_id = r.target_id)::int AS target_reporters,
            (SELECT COUNT(*) FROM blocks b WHERE b.blocked_id = r.target_id)::int AS target_blocks
     FROM reports r
     JOIN users rp ON rp.id = r.reporter_id
     JOIN users t ON t.id = r.target_id
     WHERE r.status = $1 ORDER BY r.id DESC LIMIT 100`,
    [status]
  );
  res.json(rows.map((r) => ({
    id: Number(r.id),
    reason: r.reason,
    reasonLabel: REPORT_REASONS[r.reason] || r.reason,
    details: r.details,
    evidence: r.evidence,
    snapshot: r.snapshot,
    momentId: r.moment_id === null ? null : Number(r.moment_id),
    commentId: r.comment_id === null ? null : Number(r.comment_id),
    status: r.status,
    action: r.action,
    adminNote: r.admin_note,
    createdAt: r.created_at,
    reporter: { id: Number(r.reporter_id), username: r.reporter_username, displayName: r.reporter_name, avatarUrl: r.reporter_avatar },
    target: {
      id: Number(r.target_id), username: r.target_username, displayName: r.target_name, avatarUrl: r.target_avatar,
      role: r.target_role, status: r.target_status,
      totalReports: r.target_total, reporters: r.target_reporters, blockedBy: r.target_blocks,
    },
  })));
}));

// decision: dismiss (tidak melanggar) | resolve (sudah ditangani) | suspend (resolve + tangguhkan akun terlapor)
router.post('/reports/:id/review', wrap(async (req, res) => {
  const id = v.id(req.params.id);
  const decision = v.str(req.body.decision, 'Keputusan', { pattern: /^(dismiss|resolve|suspend|remove)$/ });
  const note = v.str(req.body.note, 'Catatan', { max: 300, optional: true }) ?? null;
  let removedImage = null;
  let removedHost = null;
  await db.tx(async (client) => {
    // Hapus konten yang dilaporkan (momen atau komentar), lalu laporan dianggap selesai
    if (decision === 'remove') {
      const { rows: rp } = await client.query(`SELECT moment_id, comment_id, target_id FROM reports WHERE id = $1 AND status = 'pending' FOR UPDATE`, [id]);
      if (!rp.length) throw notFound('Laporan tidak ditemukan atau sudah ditinjau');
      if (!rp[0].moment_id && !rp[0].comment_id) throw badRequest('Laporan ini tidak punya momen atau komentar untuk dihapus');
      if (rp[0].comment_id) {
        await client.query(`DELETE FROM moment_comments WHERE id = $1`, [rp[0].comment_id]);
      } else {
        const { rows: del } = await client.query(`DELETE FROM moments WHERE id = $1 RETURNING image_url, host_id`, [rp[0].moment_id]);
        if (del.length) {
          removedImage = del[0].image_url;
          removedHost = Number(del[0].host_id);
        }
      }
    }
    const { rows } = await client.query(
      `UPDATE reports SET status = $2, action = $3, admin_note = $4, reviewed_by = $5, reviewed_at = now()
       WHERE id = $1 AND status = 'pending' RETURNING target_id`,
      [id, decision === 'dismiss' ? 'dismissed' : 'resolved', decision, note, req.user.id]
    );
    if (!rows.length) throw notFound('Laporan tidak ditemukan atau sudah ditinjau');
    if (decision === 'suspend') {
      const targetId = rows[0].target_id;
      await client.query(`UPDATE users SET status = 'suspended', updated_at = now() WHERE id = $1 AND role <> 'admin'`, [targetId]);
      await client.query(`DELETE FROM refresh_tokens WHERE user_id = $1`, [targetId]);
      // Laporan lain terhadap akun yang sama ikut dianggap selesai
      await client.query(
        `UPDATE reports SET status = 'resolved', action = 'suspend', admin_note = COALESCE(admin_note, 'Akun ditangguhkan'),
                reviewed_by = $2, reviewed_at = now()
         WHERE target_id = $1 AND status = 'pending'`,
        [targetId, req.user.id]
      );
    }
  });
  if (removedImage) await require('../lib/storage').remove(removedImage);
  if (removedHost) await notify(removedHost, 'moment', 'Momen dihapus admin', 'Momenmu dihapus karena dilaporkan melanggar aturan konten.');
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------
// Penarikan diamond host (dibayar manual oleh admin)
// ---------------------------------------------------------------------------
router.get('/withdrawals', wrap(async (req, res) => {
  const status = v.str(req.query.status ?? 'pending', 'status', { pattern: /^(pending|paid|rejected|cancelled)$/ });
  const host = (await withdraw.adminList(status)).map((w) => ({ ...w, owner: 'host' }));
  const agency = await agencyPanel.adminList(status); // penarikan komisi agency
  const dir = status === 'pending' ? 1 : -1;
  res.json([...host, ...agency].sort((a, b) => dir * (new Date(a.createdAt) - new Date(b.createdAt))));
}));

router.post('/agency-withdrawals/:id/pay', wrap(async (req, res) => {
  await agencyPanel.adminPay(req.user.id, req.params.id, req.body || {});
  res.json({ ok: true });
}));

router.post('/agency-withdrawals/:id/reject', wrap(async (req, res) => {
  await agencyPanel.adminReject(req.user.id, req.params.id, req.body || {});
  res.json({ ok: true });
}));

router.post('/withdrawals/:id/pay', wrap(async (req, res) => {
  const w = await withdraw.adminPay(req.user.id, req.params.id, req.body || {});
  realtime.emitTo(Number(w.user_id), 'withdrawal:update', { id: Number(w.id), status: 'paid' });
  await notify(Number(w.user_id), 'withdraw', 'Penarikan terkirim', `Penarikan ${money(w)} sudah dikirim ke rekening/dompet kamu.`);
  res.json({ ok: true });
}));

router.post('/withdrawals/:id/reject', wrap(async (req, res) => {
  const w = await withdraw.adminReject(req.user.id, req.params.id, req.body || {});
  realtime.emitTo(Number(w.user_id), 'withdrawal:update', { id: Number(w.id), status: 'rejected' });
  await notify(Number(w.user_id), 'withdraw', 'Penarikan ditolak', `Penarikan ${money(w)} ditolak dan diamond dikembalikan ke saldo kamu.`);
  const b = await wallet.balances(db, Number(w.user_id));
  if (b) realtime.emitTo(Number(w.user_id), 'wallet:update', b);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------
// Paket koin (layar Top up)
// ---------------------------------------------------------------------------
const mapPackage = (r) => ({
  id: r.id,
  coins: Number(r.coins),
  priceIdr: Number(r.price_idr),
  priceUsdCents: r.price_usd_cents,
  badge: r.badge,
  sortOrder: r.sort_order,
  active: r.active,
});

function packageFields(b, optional) {
  return {
    coins: v.int(b.coins, 'Jumlah koin', { min: 100, max: 1e9, optional }),
    price_idr: v.int(b.priceIdr, 'Harga Rupiah', { min: 1, max: 1e12, optional }),
    price_usd_cents: v.int(b.priceUsdCents, 'Harga USD (sen)', { min: 1, max: 1e9, optional }),
    badge: b.badge === '' ? null : v.str(b.badge, 'Label', { max: 20, optional: true }),
    sort_order: v.int(b.sortOrder, 'Urutan', { optional: true }),
    active: v.bool(b.active, 'Aktif', { optional: true }),
  };
}

router.get('/packages', wrap(async (req, res) => {
  const { rows } = await db.query(`SELECT * FROM coin_packages ORDER BY sort_order, coins`);
  res.json(rows.map(mapPackage));
}));

router.post('/packages', wrap(async (req, res) => {
  const f = packageFields(req.body || {}, false);
  try {
    const created = await db.tx(async (client) => {
      let row;
      await economy.guard(client, {}, async () => {
        const { rows } = await client.query(
          `INSERT INTO coin_packages (coins, price_idr, price_usd_cents, badge, sort_order, active)
           VALUES ($1, $2, $3, $4, COALESCE($5, 0), COALESCE($6, true)) RETURNING *`,
          [f.coins, f.price_idr, f.price_usd_cents, f.badge ?? null, f.sort_order, f.active]
        );
        row = rows[0];
      });
      return row;
    });
    res.status(201).json(mapPackage(created));
  } catch (e) {
    if (e.code === '23505') throw badRequest('Paket dengan jumlah koin ini sudah ada', 'DUPLICATE_PACKAGE');
    throw e;
  }
}));

router.patch('/packages/:id', wrap(async (req, res) => {
  const f = packageFields(req.body || {}, true);
  const sets = [];
  const params = [v.id(req.params.id)];
  for (const [col, val] of Object.entries(f)) {
    if (val === undefined) continue;
    params.push(val);
    sets.push(`${col} = $${params.length}`);
  }
  if (!sets.length) throw badRequest('Tidak ada yang diubah');
  try {
    const updated = await db.tx(async (client) => {
      let row;
      await economy.guard(client, {}, async () => {
        const { rows } = await client.query(`UPDATE coin_packages SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, params);
        row = rows[0];
      });
      return row;
    });
    if (!updated) throw notFound('Paket tidak ditemukan');
    res.json(mapPackage(updated));
  } catch (e) {
    if (e.code === '23505') throw badRequest('Paket dengan jumlah koin ini sudah ada', 'DUPLICATE_PACKAGE');
    throw e;
  }
}));

// Atur ulang password pengguna (lupa password tanpa kode pemulihan): password sementara, tampil sekali
router.post('/users/:id/reset-password', wrap(async (req, res) => {
  const r = await require('../services/account').adminResetPassword(v.id(req.params.id));
  realtime.disconnectUser(r.userId);
  res.json({ tempPassword: r.tempPassword });
}));

// Moderasi foto/video privat host (dikirim di chat, dibuka pengguna dengan koin): lihat dan hapus yang melanggar
router.get('/private-media', wrap(async (req, res) => {
  res.json(await require('../services/mediaReview').list(req.query.status));
}));
router.get('/private-media/:id/file', wrap(async (req, res) => {
  const { file } = await require('../services/mediaReview').filePath(req.params.id);
  res.set('Cache-Control', 'private, no-store');
  await storage.ensurePrivate(file);
  res.sendFile(file, (err) => {
    if (err && !res.headersSent) res.status(404).json({ error: { code: 'NOT_FOUND', message: 'File tidak ditemukan' } });
  });
}));
router.post('/private-media/:id/reject', wrap(async (req, res) => {
  await require('../services/mediaReview').reject(req.params.id, (req.body || {}).reason);
  res.json({ ok: true });
}));

// Gaji pokok host
router.get('/salary', wrap(async (req, res) => {
  res.json(await require('../services/salary').adminList());
}));
router.get('/salary-levels', wrap(async (req, res) => {
  res.json(await require('../services/salary').levels());
}));
router.patch('/salary-levels/:code', wrap(async (req, res) => {
  res.json(await require('../services/salary').adminSaveLevel(req.params.code, req.body || {}));
}));
router.get('/salary/risk', wrap(async (req, res) => {
  res.json(await require('../services/salary').risk(Number(req.query.reward) || 0, Number(req.query.target) || 0, Number(req.query.minutes) || 0));
}));
router.post('/salary', wrap(async (req, res) => {
  res.status(201).json(await require('../services/salary').adminSave(req.user.id, req.body.hostId, req.body || {}, { create: true }));
}));
router.patch('/salary/:hostId', wrap(async (req, res) => {
  res.json(await require('../services/salary').adminSave(req.user.id, req.params.hostId, req.body || {}, { create: false }));
}));
router.delete('/salary/:hostId', wrap(async (req, res) => {
  await require('../services/salary').adminRemove(req.params.hostId);
  res.json({ ok: true });
}));

// Moderasi momen: foto host harus disetujui dulu
router.get('/moments', wrap(async (req, res) => {
  const status = ['pending', 'approved', 'rejected'].includes(req.query.status) ? req.query.status : 'pending';
  const { rows } = await db.query(
    `SELECT m.id, m.body, m.image_url, m.status, m.reject_reason, m.created_at, m.views, u.id AS host_id, u.display_name,
       (SELECT COUNT(*) FROM moment_likes l WHERE l.moment_id = m.id)::int AS likes
     FROM moments m JOIN users u ON u.id = m.host_id WHERE m.status = $1 ORDER BY m.id ${status === 'pending' ? 'ASC' : 'DESC'} LIMIT 100`,
    [status]
  );
  res.json(rows.map((r) => ({ id: Number(r.id), body: r.body, imageUrl: r.image_url, status: r.status, rejectReason: r.reject_reason, createdAt: r.created_at, views: r.views, likes: r.likes, hostId: Number(r.host_id), displayName: r.display_name })));
}));

router.post('/moments/:id/approve', wrap(async (req, res) => {
  const { rows } = await db.query(`UPDATE moments SET status = 'approved', reject_reason = NULL WHERE id = $1 RETURNING host_id`, [v.id(req.params.id)]);
  if (!rows.length) throw notFound('Momen tidak ditemukan');
  await notify(Number(rows[0].host_id), 'moment', 'Foto momen disetujui', 'Momenmu sudah disetujui dan tampil ke pengguna.');
  res.json({ ok: true });
}));

// Tolak: foto langsung dihapus dari server; teks (jika ada) tetap tersimpan sebagai riwayat
router.post('/moments/:id/reject', wrap(async (req, res) => {
  const reason = v.str(req.body.reason, 'Alasan', { min: 3, max: 200 });
  const { rows } = await db.query(
    `UPDATE moments m SET status = 'rejected', reject_reason = $2, image_url = NULL
     FROM (SELECT id, image_url FROM moments WHERE id = $1) o WHERE m.id = o.id RETURNING o.image_url, m.host_id`,
    [v.id(req.params.id), reason]
  );
  if (!rows.length) throw notFound('Momen tidak ditemukan');
  if (rows[0].image_url) await require('../lib/storage').remove(rows[0].image_url);
  await notify(Number(rows[0].host_id), 'moment', 'Foto momen ditolak', `Alasan: ${reason}`);
  res.json({ ok: true });
}));

router.delete('/moments/:id', wrap(async (req, res) => {
  const { rows } = await db.query(`DELETE FROM moments WHERE id = $1 RETURNING image_url`, [v.id(req.params.id)]);
  if (rows.length && rows[0].image_url) await require('../lib/storage').remove(rows[0].image_url);
  res.json({ ok: true });
}));

router.delete('/packages/:id', wrap(async (req, res) => {
  const { rowCount } = await db.query(`DELETE FROM coin_packages WHERE id = $1`, [v.id(req.params.id)]);
  if (!rowCount) throw notFound('Paket tidak ditemukan');
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------
// Tugas mingguan host (target pendapatan diamond seminggu, hadiah koin)
// ---------------------------------------------------------------------------
const mapWeekly = (r) => ({
  id: Number(r.id),
  title: r.title,
  target: Number(r.target),
  rewardDiamond: r.reward_diamond,
  period: r.period,
  metric: r.metric,
  sortOrder: r.sort_order,
  active: r.active,
});

function weeklyFields(b, optional) {
  return {
    title: v.str(b.title, 'Judul', { min: 3, max: 120, optional }),
    target: v.int(b.target, 'Target diamond', { min: 1, max: 1e12, optional }),
    period: b.period === undefined && optional ? undefined : ['daily', 'weekly'].includes(b.period) ? b.period : (optional ? undefined : 'weekly'),
    metric: b.metric === undefined && optional ? undefined : ['earnings', 'live_minutes', 'moments'].includes(b.metric) ? b.metric : (optional ? undefined : 'earnings'),
    reward_diamond: v.int(b.rewardDiamond, 'Hadiah diamond', { min: 0, max: 1e9, optional }),
    sort_order: v.int(b.sortOrder, 'Urutan', { optional: true }),
    active: v.bool(b.active, 'Aktif', { optional: true }),
  };
}

router.get('/host-tasks', wrap(async (req, res) => {
  const { rows } = await db.query(`SELECT * FROM host_weekly_tasks ORDER BY sort_order, id`);
  res.json(rows.map(mapWeekly));
}));

router.post('/host-tasks', wrap(async (req, res) => {
  const f = weeklyFields(req.body || {}, false);
  const { rows } = await db.query(
    `INSERT INTO host_weekly_tasks (title, target, reward_diamond, sort_order, active, period, metric)
     VALUES ($1, $2, $3, COALESCE($4, 0), COALESCE($5, true), $6, $7) RETURNING *`,
    [f.title, f.target, f.reward_diamond, f.sort_order, f.active, f.period, f.metric]
  );
  res.status(201).json(mapWeekly(rows[0]));
}));

router.patch('/host-tasks/:id', wrap(async (req, res) => {
  const f = weeklyFields(req.body || {}, true);
  const sets = [];
  const params = [v.id(req.params.id)];
  for (const [col, val] of Object.entries(f)) {
    if (val === undefined) continue;
    params.push(val);
    sets.push(`${col} = $${params.length}`);
  }
  if (!sets.length) throw badRequest('Tidak ada yang diubah');
  const { rows } = await db.query(`UPDATE host_weekly_tasks SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, params);
  if (!rows.length) throw notFound('Tugas tidak ditemukan');
  res.json(mapWeekly(rows[0]));
}));

router.delete('/host-tasks/:id', wrap(async (req, res) => {
  const { rowCount } = await db.query(`DELETE FROM host_weekly_tasks WHERE id = $1`, [v.id(req.params.id)]);
  if (!rowCount) throw notFound('Tugas tidak ditemukan');
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------
// Promo top up 3 hari (bayar sekali, koin diklaim per hari)
// ---------------------------------------------------------------------------
const mapPromo = (r) => ({
  id: Number(r.id),
  title: r.title,
  priceIdr: Number(r.price_idr),
  originalPriceIdr: Number(r.original_price_idr),
  days: [r.day1, r.day2, r.day3],
  active: r.active,
});

function promoFields(b, optional) {
  const days = Array.isArray(b.days) ? b.days : [undefined, undefined, undefined];
  return {
    title: v.str(b.title, 'Judul', { min: 3, max: 80, optional }),
    price_idr: v.int(b.priceIdr, 'Harga bayar', { min: 1, max: 1e12, optional }),
    original_price_idr: v.int(b.originalPriceIdr, 'Harga coret', { min: 0, max: 1e12, optional }),
    day1: v.int(days[0], 'Koin hari 1', { min: 0, max: 1e9, optional }),
    day2: v.int(days[1], 'Koin hari 2', { min: 0, max: 1e9, optional }),
    day3: v.int(days[2], 'Koin hari 3', { min: 0, max: 1e9, optional }),
    active: v.bool(b.active, 'Aktif', { optional: true }),
  };
}

router.get('/topup-promos', wrap(async (req, res) => {
  const { rows } = await db.query(`SELECT * FROM topup_promos ORDER BY id`);
  res.json(rows.map(mapPromo));
}));

router.post('/topup-promos', wrap(async (req, res) => {
  const f = promoFields(req.body || {}, false);
  const { rows } = await db.query(
    `INSERT INTO topup_promos (title, price_idr, original_price_idr, day1, day2, day3, active)
     VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7, true)) RETURNING *`,
    [f.title, f.price_idr, f.original_price_idr, f.day1, f.day2, f.day3, f.active]
  );
  res.status(201).json(mapPromo(rows[0]));
}));

router.patch('/topup-promos/:id', wrap(async (req, res) => {
  const f = promoFields(req.body || {}, true);
  const sets = [];
  const params = [v.id(req.params.id)];
  for (const [col, val] of Object.entries(f)) {
    if (val === undefined) continue;
    params.push(val);
    sets.push(`${col} = $${params.length}`);
  }
  if (!sets.length) throw badRequest('Tidak ada yang diubah');
  const { rows } = await db.query(`UPDATE topup_promos SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, params);
  if (!rows.length) throw notFound('Promo tidak ditemukan');
  res.json(mapPromo(rows[0]));
}));

// Kartu margin: untung/rugi platform per koin dengan pengaturan saat ini
router.get('/margin', wrap(async (req, res) => {
  res.json(await economy.currentMargin());
}));

// ---------------------------------------------------------------------------
// Agency
// ---------------------------------------------------------------------------
function mapAgency(a) {
  return {
    id: Number(a.id),
    name: a.name,
    code: a.code,
    commissionRate: Number(a.commission_rate),
    active: a.active,
    earningsTotal: Number(a.earnings_total),
    balance: Number(a.balance ?? 0),
    username: a.username || null,
    loginSet: !!a.password_hash,
    countryCode: a.country_code ? a.country_code.trim() : null,
    contact: a.contact,
    hosts: a.hosts === undefined ? undefined : Number(a.hosts),
    parentId: a.parent_id ? Number(a.parent_id) : null,
    parentName: a.parent_name || null,
    createdAt: a.created_at,
  };
}

async function checkRate(rate) {
  if (rate === undefined) return;
  const n = Number(rate);
  if (!(n >= 0 && n <= 1)) {
    throw badRequest('Komisi agency harus 0 sampai 1 (persen dari penghasilan host, dibayar dari bagian app)');
  }
}

// Atur login panel agency (username, password awal / reset, negara untuk metode penarikan)
router.put('/agencies/:id/login', wrap(async (req, res) => {
  await agencyPanel.adminSetLogin(req.params.id, req.body || {});
  res.json({ ok: true });
}));

// Pendaftaran sub-agency (dari tautan undangan agency)
router.get('/agency-applications', wrap(async (req, res) => res.json(await require('../services/subAgency').adminList(req.query.status))));
router.post('/agency-applications/:id/approve', wrap(async (req, res) => res.json(await require('../services/subAgency').adminApprove(req.params.id, req.body || {}))));
router.post('/agency-applications/:id/reject', wrap(async (req, res) => res.json(await require('../services/subAgency').adminReject(req.params.id, req.body || {}))));

router.get('/agencies', wrap(async (req, res) => {
  const { rows } = await db.query(
    `SELECT a.*, p.name AS parent_name, (SELECT COUNT(*) FROM users u WHERE u.agency_id = a.id) AS hosts
     FROM agencies a LEFT JOIN agencies p ON p.id = a.parent_id ORDER BY a.id`
  );
  res.json(rows.map(mapAgency));
}));

router.post('/agencies', wrap(async (req, res) => {
  const b = req.body || {};
  const name = v.str(b.name, 'Nama agency', { min: 2, max: 80 });
  let code = v.str(b.code, 'Kode', { min: 4, max: 16, optional: true, pattern: /^[A-Za-z0-9]+$/ });
  code = code ? code.toUpperCase() : crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 6);
  await checkRate(b.commissionRate);
  await economy.guard(db, { agencyRate: b.commissionRate ?? economy.DEFAULT_AGENCY_RATE });
  const contact = v.str(b.contact, 'Kontak', { max: 120, optional: true });
  try {
    const { rows } = await db.query(
      `INSERT INTO agencies (name, code, commission_rate, contact) VALUES ($1, $2, COALESCE($3, 0.1), $4) RETURNING *`,
      [name, code, b.commissionRate ?? null, contact ?? null]
    );
    res.status(201).json(mapAgency(rows[0]));
  } catch (e) {
    if (e.code === '23505') throw badRequest('Kode agency sudah dipakai', 'CODE_TAKEN');
    throw e;
  }
}));

router.patch('/agencies/:id', wrap(async (req, res) => {
  const b = req.body || {};
  await checkRate(b.commissionRate);
  if (b.commissionRate !== undefined) await economy.guard(db, { agencyRate: b.commissionRate });
  const { rows } = await db.query(
    `UPDATE agencies SET
       name = COALESCE($2, name),
       commission_rate = COALESCE($3, commission_rate),
       active = COALESCE($4, active),
       contact = COALESCE($5, contact)
     WHERE id = $1 RETURNING *`,
    [
      v.id(req.params.id),
      v.str(b.name, 'Nama agency', { min: 2, max: 80, optional: true }) ?? null,
      b.commissionRate ?? null,
      v.bool(b.active, 'Aktif', { optional: true }) ?? null,
      v.str(b.contact, 'Kontak', { max: 120, optional: true }) ?? null,
    ]
  );
  if (!rows.length) throw notFound('Agency tidak ditemukan');
  res.json(mapAgency(rows[0]));
}));

// ---------------------------------------------------------------------------
// Verifikasi wajah host
// ---------------------------------------------------------------------------
router.get('/verifications', wrap(async (req, res) => {
  const status = v.str(req.query.status ?? 'pending', 'status', { pattern: /^(pending|approved|rejected)$/ });
  const { rows } = await db.query(
    `SELECT vf.*, u.display_name, u.username, u.avatar_url, u.birth_date, a.name AS agency_name
     FROM verifications vf JOIN users u ON u.id = vf.user_id LEFT JOIN agencies a ON a.id = u.agency_id
     WHERE vf.status = $1 ORDER BY vf.id LIMIT 100`,
    [status]
  );
  res.json(rows.map((r) => ({
    id: Number(r.id),
    userId: Number(r.user_id),
    displayName: r.display_name,
    username: r.username,
    avatarUrl: r.avatar_url,
    birthDate: r.birth_date,
    agencyName: r.agency_name,
    steps: describe(r.steps),
    photoUrls: r.photo_urls,
    durationMs: r.duration_ms,
    status: r.status,
    rejectReason: r.reject_reason,
    createdAt: r.created_at,
  })));
}));

router.post('/verifications/:id/approve', wrap(async (req, res) => {
  const id = v.id(req.params.id);
  await db.tx(async (client) => {
    const { rows } = await client.query(
      `UPDATE verifications SET status = 'approved', reviewed_by = $2, reviewed_at = now()
       WHERE id = $1 AND status = 'pending' RETURNING user_id`,
      [id, req.user.id]
    );
    if (!rows.length) throw notFound('Verifikasi tidak ditemukan atau sudah ditinjau');
    // Host terverifikasi: centang biru, tampil di daftar host
    await client.query(
      `UPDATE users SET verified = true, host_status = 'approved', updated_at = now() WHERE id = $1`,
      [rows[0].user_id]
    );
  });
  res.json({ ok: true });
}));

router.post('/verifications/:id/reject', wrap(async (req, res) => {
  const id = v.id(req.params.id);
  const reason = v.str(req.body.reason, 'Alasan', { min: 3, max: 200 });
  const { rows } = await db.query(
    `UPDATE verifications SET status = 'rejected', reject_reason = $3, reviewed_by = $2, reviewed_at = now()
     WHERE id = $1 AND status = 'pending' RETURNING user_id`,
    [id, req.user.id, reason]
  );
  if (!rows.length) throw notFound('Verifikasi tidak ditemukan atau sudah ditinjau');
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------
// Cek foto host (album & foto profil baru)
// ---------------------------------------------------------------------------
router.get('/photos/pending', wrap(async (req, res) => {
  const [album, avatars] = await Promise.all([
    db.query(
      `SELECT p.id, p.url, p.user_id, u.display_name FROM user_photos p JOIN users u ON u.id = p.user_id
       WHERE p.status = 'pending' ORDER BY p.id LIMIT 200`
    ),
    db.query(
      `SELECT id AS user_id, pending_avatar_url AS url, display_name FROM users
       WHERE pending_avatar_url IS NOT NULL ORDER BY updated_at LIMIT 200`
    ),
  ]);
  res.json({
    album: album.rows.map((r) => ({ id: Number(r.id), url: r.url, userId: Number(r.user_id), displayName: r.display_name })),
    avatars: avatars.rows.map((r) => ({ userId: Number(r.user_id), url: r.url, displayName: r.display_name })),
  });
}));

router.post('/photos/:id/approve', wrap(async (req, res) => {
  const { rows } = await db.query(
    `UPDATE user_photos SET status = 'approved', reject_reason = NULL WHERE id = $1 RETURNING user_id`,
    [v.id(req.params.id)]
  );
  if (!rows.length) throw notFound('Foto tidak ditemukan');
  await notify(Number(rows[0].user_id), 'photo', 'Foto album disetujui', 'Foto albummu sudah disetujui dan tampil ke pengguna.');
  res.json({ ok: true });
}));

router.post('/photos/:id/reject', wrap(async (req, res) => {
  const reason = v.str(req.body.reason, 'Alasan', { min: 3, max: 200 });
  const { rows } = await db.query(
    `UPDATE user_photos SET status = 'rejected', reject_reason = $2 WHERE id = $1 RETURNING user_id`,
    [v.id(req.params.id), reason]
  );
  if (!rows.length) throw notFound('Foto tidak ditemukan');
  await notify(Number(rows[0].user_id), 'photo', 'Foto album ditolak', `Alasan: ${reason}`);
  res.json({ ok: true });
}));

router.post('/users/:id/avatar/approve', wrap(async (req, res) => {
  const userId = v.id(req.params.id);
  const { rows } = await db.query(
    `SELECT avatar_url, pending_avatar_url FROM users WHERE id = $1`, [userId]
  );
  if (!rows.length || !rows[0].pending_avatar_url) throw notFound('Tidak ada foto profil yang menunggu');
  await db.query(
    `UPDATE users SET avatar_url = pending_avatar_url, pending_avatar_url = NULL, updated_at = now() WHERE id = $1`,
    [userId]
  );
  if (rows[0].avatar_url) await storage.remove(rows[0].avatar_url);
  await notify(userId, 'avatar', 'Foto profil disetujui', 'Foto profil barumu sudah disetujui dan tampil ke pengguna.');
  res.json({ ok: true });
}));

router.post('/users/:id/avatar/reject', wrap(async (req, res) => {
  const userId = v.id(req.params.id);
  const { rows } = await db.query(
    `UPDATE users u SET pending_avatar_url = NULL, updated_at = now()
     FROM (SELECT pending_avatar_url AS old FROM users WHERE id = $1) o
     WHERE u.id = $1 AND o.old IS NOT NULL RETURNING o.old`,
    [userId]
  );
  if (!rows.length) throw notFound('Tidak ada foto profil yang menunggu');
  await storage.remove(rows[0].old);
  await notify(userId, 'avatar', 'Foto profil ditolak', 'Foto profil barumu tidak disetujui. Silakan unggah foto lain.');
  res.json({ ok: true });
}));

// ---- Live stream: pantau siaran aktif dan hentikan yang melanggar ----
router.get('/live', wrap(async (req, res) => {
  res.json(await require('../services/live').adminList());
}));

// Buka kunci room tiket (mis. host melanggar): penonton baru boleh masuk tanpa tiket
router.post('/live/:id/unlock', wrap(async (req, res) => {
  const { rowCount } = await db.query(`UPDATE live_streams SET ticket_gift_id = NULL WHERE id = $1 AND status <> 'ended' AND ticket_gift_id IS NOT NULL`, [v.id(req.params.id)]);
  if (!rowCount) throw notFound('Siaran tidak ditemukan atau room tidak dikunci');
  res.json({ ok: true });
}));

// Gambar tampilan PK yang menggantikan bawaan app (slot -> url)
const PK_SLOTS = ['frame', 'vs', 'win', 'lose', 'draw', 'start', 'crown', 'bar', 'mvp', 'n3', 'n2', 'n1'];
router.post('/pk/assets/:slot', storage.single, wrap(async (req, res) => {
  const slot = req.params.slot;
  if (!PK_SLOTS.includes(slot)) throw badRequest('Slot gambar tidak dikenal');
  const saved = await storage.save(req);
  const cur = (await getSettings()).pk_assets || {};
  if (cur[slot]) await storage.remove(cur[slot]);
  const next = { ...cur, [slot]: saved.url };
  await require('../services/settings').updateSettings({ pk_assets: next });
  res.json({ assets: next });
}));
router.delete('/pk/assets/:slot', wrap(async (req, res) => {
  const slot = req.params.slot;
  const cur = (await getSettings()).pk_assets || {};
  if (cur[slot]) await storage.remove(cur[slot]);
  const next = { ...cur };
  delete next[slot];
  await require('../services/settings').updateSettings({ pk_assets: next });
  res.json({ assets: next });
}));

// Bukti siaran (foto tangkapan layar host)
router.get('/live/snapshots', wrap(async (req, res) => {
  const q = req.query || {};
  res.json({ items: await require('../services/liveSnap').list({
    streamId: q.streamId ? v.id(q.streamId) : null, hostId: q.hostId ? v.id(q.hostId) : null, limit: Number(q.limit) || 60,
  }) });
}));
router.delete('/live/snapshots/:id', wrap(async (req, res) => {
  await require('../services/liveSnap').remove(v.id(req.params.id));
  res.json({ ok: true });
}));
router.post('/live/:id/snapshot-request', wrap(async (req, res) => {
  res.json(await require('../services/liveSnap').request(v.id(req.params.id)));
}));

// Hentikan siaran. note = alasan (dilihat host), banMinutes = larangan siaran lagi selama N menit (0 = tidak ada)
router.post('/live/:id/end', wrap(async (req, res) => {
  const b = req.body || {};
  const note = v.str(b.note, 'Alasan', { max: 200, optional: true }) || null;
  const banMinutes = v.int(b.banMinutes ?? 0, 'Larangan siaran (menit)', { min: 0, max: 60 * 24 * 30 });
  const ended = await require('../services/live').end(v.id(req.params.id), 'admin', note, banMinutes);
  if (!ended) throw notFound('Siaran tidak ditemukan atau sudah berakhir');
  if (banMinutes > 0) {
    await db.query(`UPDATE users SET live_banned_until = now() + ($2 || ' minutes')::interval WHERE id = $1`, [ended.host_id, String(banMinutes)]);
  }
  res.json({ ok: true });
}));

// Cabut larangan siaran
router.post('/users/:id/live-unban', wrap(async (req, res) => {
  await db.query(`UPDATE users SET live_banned_until = NULL WHERE id = $1`, [v.id(req.params.id)]);
  res.json({ ok: true });
}));


// ---------------------------------------------------------------------------
// Umpan balik pengguna
// ---------------------------------------------------------------------------
router.get('/feedback', wrap(async (req, res) => {
  const status = v.str(req.query.status ?? 'open', 'status', { pattern: /^(open|replied)$/ });
  const { rows } = await db.query(
    `SELECT f.*, u.username, u.display_name, u.avatar_url, u.role
     FROM feedback f JOIN users u ON u.id = f.user_id
     WHERE f.status = $1 ORDER BY f.id DESC LIMIT 100`, [status]);
  res.json(rows.map((r) => ({
    id: Number(r.id), category: r.category, message: r.message, status: r.status,
    reply: r.reply, repliedAt: r.replied_at, createdAt: r.created_at,
    user: { id: Number(r.user_id), username: r.username, displayName: r.display_name, avatarUrl: r.avatar_url, role: r.role },
  })));
}));

router.post('/feedback/:id/reply', wrap(async (req, res) => {
  const id = v.id(req.params.id);
  const reply = v.str(req.body.reply, 'Balasan', { min: 2, max: 1000 });
  const { rows } = await db.query(
    `UPDATE feedback SET reply = $2, status = 'replied', replied_by = $3, replied_at = now(), user_seen = false
     WHERE id = $1 RETURNING user_id`, [id, reply, req.user.id]);
  if (!rows.length) throw notFound('Umpan balik tidak ditemukan');
  const uid = Number(rows[0].user_id);
  await notify(uid, 'feedback', 'Admin membalas umpan balik Anda', reply.slice(0, 120), { feedbackId: id });
  require('../services/push').notifyLater(uid, { title: 'Admin membalas umpan balik Anda', body: reply, data: { type: 'feedback' } });
  res.json({ ok: true });
}));

module.exports = router;
