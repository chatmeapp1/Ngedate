const fs = require('fs');
const path = require('path');
const db = require('../db');
const storage = require('../lib/storage');

const SEED_DIR = path.join(__dirname, '..', '..', 'seed', 'banners');
const PRESETS = [
  { file: 'agency.jpg', title: 'Pendaftaran agency', link_type: 'whatsapp', link_value: '6281310731314', sort_order: 1 },
  { file: 'topup.jpg', title: 'Top up koin', link_type: 'route', link_value: '/topup', sort_order: 2 },
  { file: 'vip.jpg', title: 'Keuntungan VIP', link_type: 'route', link_value: '/vip', sort_order: 3 },
];

/** Banner contoh saat tabel masih kosong (pertama kali dipakai): disalin ke folder unggahan lalu didaftarkan. */
async function seedDefaults() {
  const { rows } = await db.query(`SELECT COUNT(*)::int AS n FROM banners`);
  if (rows[0].n > 0) return 0;
  let n = 0;
  for (const p of PRESETS) {
    const src = path.join(SEED_DIR, p.file);
    if (!fs.existsSync(src)) continue;
    const name = `seed-banner-${p.file}`;
    await fs.promises.copyFile(src, path.join(storage.UPLOAD_DIR, name));
    await require('../lib/s3media').putFile('uploads', name, storage.UPLOAD_DIR);
    await db.query(`INSERT INTO banners (title, image_url, link_type, link_value, sort_order) VALUES ($1, $2, $3, $4, $5)`, [p.title, `/uploads/${name}`, p.link_type, p.link_value, p.sort_order]);
    n++;
  }
  return n;
}

const abs = (url, base) => (String(url).startsWith('/') ? `${base}${url}` : url);

const map = (r, base) => ({
  id: Number(r.id),
  title: r.title,
  imageUrl: abs(r.image_url, base),
  linkType: r.link_type,
  linkValue: r.link_value,
  sortOrder: r.sort_order,
  active: r.active,
});

async function listActive(base) {
  const { rows } = await db.query(`SELECT * FROM banners WHERE active ORDER BY sort_order, id`);
  return rows.map((r) => map(r, base));
}

async function listAll(base) {
  const { rows } = await db.query(`SELECT * FROM banners ORDER BY sort_order, id`);
  return rows.map((r) => map(r, base));
}

module.exports = { seedDefaults, listActive, listAll, map };
