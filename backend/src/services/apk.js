const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/**
 * APK terbaru yang disajikan di /amora.apk.
 * Disimpan di APK_DIR (default backend/apk-files, di luar folder uploads supaya tidak ikut terhapus reset).
 */
const MAX_BYTES = 300 * 1024 * 1024;

function dir() {
  const d = path.resolve(process.env.APK_DIR || path.join(__dirname, '..', '..', 'apk-files'));
  fs.mkdirSync(d, { recursive: true });
  return d;
}
const filePath = () => path.join(dir(), 'amora.apk');
const metaPath = () => path.join(dir(), 'meta.json');

function info() {
  try {
    const m = JSON.parse(fs.readFileSync(metaPath(), 'utf8'));
    if (!fs.existsSync(filePath())) return null;
    return m;
  } catch (e) {
    return null;
  }
}

/** Simpan stream (badan permintaan) sebagai APK baru: tulis ke file sementara, cek, lalu ganti atomik. */
async function saveStream(stream, { source, version }) {
  const tmp = path.join(dir(), `upload-${crypto.randomBytes(6).toString('hex')}.tmp`);
  const out = fs.createWriteStream(tmp);
  const hash = crypto.createHash('sha256');
  let size = 0;
  let head = Buffer.alloc(0);
  try {
    await new Promise((resolve, reject) => {
      stream.on('data', (chunk) => {
        size += chunk.length;
        if (head.length < 4) head = Buffer.concat([head, chunk]).subarray(0, 4);
        if (size > MAX_BYTES) {
          const e = new Error('too large');
          e.code = 'TOO_LARGE';
          stream.destroy();
          return reject(e);
        }
        hash.update(chunk);
        if (!out.write(chunk)) {
          stream.pause();
          out.once('drain', () => stream.resume());
        }
      });
      stream.on('end', () => out.end(resolve));
      stream.on('error', reject);
      stream.on('aborted', () => reject(new Error('aborted')));
      out.on('error', reject);
    });
    if (size < 1024 * 1024) throw Object.assign(new Error('small'), { code: 'BAD_FILE' });
    if (head.toString('latin1') !== 'PK\x03\x04') throw Object.assign(new Error('not apk'), { code: 'BAD_FILE' });
    const meta = {
      size,
      sha256: hash.digest('hex'),
      uploadedAt: new Date().toISOString(),
      source: source === 'ci' ? 'ci' : 'admin',
      version: String(version || '').replace(/[^\w.\-+]/g, '').slice(0, 40),
    };
    await fs.promises.rename(tmp, filePath());
    await fs.promises.writeFile(metaPath(), JSON.stringify(meta));
    return meta;
  } catch (e) {
    out.destroy();
    await fs.promises.rm(tmp, { force: true });
    throw e;
  }
}

module.exports = { info, saveStream, filePath, MAX_BYTES };
