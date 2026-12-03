/**
 * Penyimpanan media di Amazon S3 (opsional). Aktif bila MEDIA_S3_BUCKET diisi.
 *
 * Model: S3 = penyimpanan utama yang tahan lama; disk server = cache.
 *  - Setiap file baru ditulis ke disk (seperti biasa) lalu disalin ke S3.
 *  - File yang tidak ada di disk (mis. setelah disk dibersihkan) diambil dari S3 saat diminta.
 *  - URL file tidak berubah (/uploads/<nama>), jadi database tidak perlu diubah.
 * Kredensial diambil otomatis dari IAM Role server (tanpa access key di .env).
 *
 * Kunci di bucket: uploads/<nama> (publik lewat backend) dan private/<nama> (media privat host).
 */
const fs = require('fs');
const path = require('path');

const TYPES = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
};

let client = null;
let sdk = null;

const bucket = () => (process.env.MEDIA_S3_BUCKET || '').trim();
const enabled = () => !!bucket();
const key = (kind, name) => `${kind}/${name}`;
const safeName = (name) => /^[\w.-]+$/.test(name) && !name.includes('..');

function getClient() {
  if (!client) {
    sdk = sdk || require('@aws-sdk/client-s3');
    client = new sdk.S3Client({ region: process.env.AWS_REGION || 'ap-southeast-1' });
  }
  return client;
}

// Untuk tes: ganti klien dengan tiruan
function setClient(c, s) {
  client = c;
  sdk = s || { PutObjectCommand: class { constructor(i) { this.input = i; } }, GetObjectCommand: class { constructor(i) { this.input = i; } }, DeleteObjectCommand: class { constructor(i) { this.input = i; } } };
}

/** Salin file lokal ke S3. Tidak pernah melempar error: kegagalan dicatat, file lokal tetap ada. */
async function putFile(kind, name, dir) {
  if (!enabled() || !safeName(name)) return false;
  const file = path.join(dir, name);
  try {
    sdk = sdk || require('@aws-sdk/client-s3');
    const body = await fs.promises.readFile(file);
    await getClient().send(new sdk.PutObjectCommand({
      Bucket: bucket(),
      Key: key(kind, name),
      Body: body,
      ContentType: TYPES[path.extname(name).toLowerCase()] || 'application/octet-stream',
    }));
    return true;
  } catch (e) {
    console.warn('[s3] gagal mengunggah', key(kind, name), e && e.message);
    return false;
  }
}

/** Pastikan file ada di disk; bila tidak, ambil dari S3. Mengembalikan true bila file tersedia. */
async function ensureLocal(kind, name, dir) {
  if (!safeName(name)) return false;
  const file = path.join(dir, name);
  if (fs.existsSync(file)) return true;
  if (!enabled()) return false;
  try {
    sdk = sdk || require('@aws-sdk/client-s3');
    const res = await getClient().send(new sdk.GetObjectCommand({ Bucket: bucket(), Key: key(kind, name) }));
    const chunks = [];
    for await (const c of res.Body) chunks.push(c);
    const tmp = `${file}.part-${process.pid}-${Date.now()}`;
    await fs.promises.writeFile(tmp, Buffer.concat(chunks));
    await fs.promises.rename(tmp, file);
    return true;
  } catch (e) {
    if (!(e && (e.name === 'NoSuchKey' || e.name === 'NotFound' || (e.$metadata && e.$metadata.httpStatusCode === 404)))) {
      console.warn('[s3] gagal mengambil', key(kind, name), e && e.message);
    }
    return false;
  }
}

/** Hapus file dari S3 (diam bila gagal). */
async function del(kind, name) {
  if (!enabled() || !safeName(name)) return;
  try {
    sdk = sdk || require('@aws-sdk/client-s3');
    await getClient().send(new sdk.DeleteObjectCommand({ Bucket: bucket(), Key: key(kind, name) }));
  } catch (e) {
    console.warn('[s3] gagal menghapus', key(kind, name), e && e.message);
  }
}

module.exports = { enabled, putFile, ensureLocal, del, setClient, safeName };
