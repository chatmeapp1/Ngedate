/**
 * Penyimpanan media di S3 (tiruan): file baru disalin ke S3, file yang hilang dari disk diambil lagi dari S3,
 * penghapusan ikut menghapus di S3, dan tanpa MEDIA_S3_BUCKET perilaku lama tidak berubah.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

process.env.NODE_ENV = 'test';
if (!process.env.DATABASE_URL || !/test/.test(process.env.DATABASE_URL)) {
  throw new Error('Set DATABASE_URL ke database khusus test (nama mengandung "test")');
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 's3media-'));
process.env.UPLOAD_DIR = path.join(tmp, 'uploads');
process.env.PRIVATE_DIR = path.join(tmp, 'private');
fs.mkdirSync(process.env.UPLOAD_DIR, { recursive: true });
fs.mkdirSync(process.env.PRIVATE_DIR, { recursive: true });

const db = require('../src/db');
const s3 = require('../src/lib/s3media');
const storage = require('../src/lib/storage');
const { createApp } = require('../src/app');

// S3 tiruan di memori
const store = new Map();
const calls = [];
class Put { constructor(i) { this.i = i; this.t = 'put'; } }
class Get { constructor(i) { this.i = i; this.t = 'get'; } }
class Del { constructor(i) { this.i = i; this.t = 'del'; } }
const fake = {
  async send(cmd) {
    calls.push(`${cmd.t}:${cmd.i.Bucket}/${cmd.i.Key}`);
    if (cmd.t === 'put') { store.set(cmd.i.Key, { body: Buffer.from(cmd.i.Body), type: cmd.i.ContentType }); return {}; }
    if (cmd.t === 'del') { store.delete(cmd.i.Key); return {}; }
    const o = store.get(cmd.i.Key);
    if (!o) { const e = new Error('nope'); e.name = 'NoSuchKey'; throw e; }
    return { Body: (async function* () { yield o.body; })() };
  },
};

let server;
let base;
before(async () => {
  s3.setClient(fake, { PutObjectCommand: Put, GetObjectCommand: Get, DeleteObjectCommand: Del });
  server = http.createServer(createApp());
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await db.pool.end();
  delete process.env.MEDIA_S3_BUCKET;
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('tanpa MEDIA_S3_BUCKET: tidak ada panggilan ke S3 dan file lokal tetap dilayani', async () => {
  delete process.env.MEDIA_S3_BUCKET;
  assert.equal(s3.enabled(), false);
  fs.writeFileSync(path.join(storage.UPLOAD_DIR, 'lokal.jpg'), 'abc');
  const before = calls.length;
  assert.equal(await s3.putFile('uploads', 'lokal.jpg', storage.UPLOAD_DIR), false);
  const r = await fetch(`${base}/uploads/lokal.jpg`);
  assert.equal(r.status, 200);
  assert.equal(calls.length, before);
  const missing = await fetch(`${base}/uploads/tidak-ada.jpg`);
  assert.equal(missing.status, 404);
});

test('unggah baru disalin ke S3 dengan kunci dan tipe yang benar', async () => {
  process.env.MEDIA_S3_BUCKET = 'bucket-tes';
  fs.writeFileSync(path.join(storage.UPLOAD_DIR, 'foto1.jpg'), 'isi-foto');
  assert.equal(await s3.putFile('uploads', 'foto1.jpg', storage.UPLOAD_DIR), true);
  assert.equal(store.get('uploads/foto1.jpg').body.toString(), 'isi-foto');
  assert.equal(store.get('uploads/foto1.jpg').type, 'image/jpeg');
  fs.writeFileSync(path.join(storage.PRIVATE_DIR, 'rahasia.mp4'), 'vid');
  await s3.putFile('private', 'rahasia.mp4', storage.PRIVATE_DIR);
  assert.ok(store.has('private/rahasia.mp4'));
  assert.ok(calls.includes('put:bucket-tes/uploads/foto1.jpg'));
});

test('file hilang dari disk diambil lagi dari S3 lalu dilayani', async () => {
  fs.unlinkSync(path.join(storage.UPLOAD_DIR, 'foto1.jpg'));
  const r = await fetch(`${base}/uploads/foto1.jpg`);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'isi-foto');
  assert.ok(fs.existsSync(path.join(storage.UPLOAD_DIR, 'foto1.jpg')), 'disimpan kembali sebagai cache');
  const none = await fetch(`${base}/uploads/tak-ada-di-mana.jpg`);
  assert.equal(none.status, 404);
});

test('media privat juga bisa dipulihkan dari S3', async () => {
  fs.unlinkSync(path.join(storage.PRIVATE_DIR, 'rahasia.mp4'));
  assert.equal(await storage.ensurePrivate('rahasia.mp4'), true);
  assert.equal(fs.readFileSync(path.join(storage.PRIVATE_DIR, 'rahasia.mp4'), 'utf8'), 'vid');
  assert.equal(await storage.ensurePrivate('tidak-ada.mp4'), false);
});

test('hapus file ikut menghapus salinan di S3', async () => {
  await storage.remove('http://x/uploads/foto1.jpg');
  assert.equal(fs.existsSync(path.join(storage.UPLOAD_DIR, 'foto1.jpg')), false);
  assert.equal(store.has('uploads/foto1.jpg'), false);
});

test('nama file berbahaya ditolak', async () => {
  assert.equal(s3.safeName('../../etc/passwd'), false);
  assert.equal(s3.safeName('a/b.jpg'), false);
  assert.equal(await s3.ensureLocal('uploads', '../x', storage.UPLOAD_DIR), false);
  const before = calls.length;
  await s3.putFile('uploads', '../x', storage.UPLOAD_DIR);
  await s3.del('uploads', 'a/b');
  assert.equal(calls.length, before);
});

test('kegagalan S3 tidak menggagalkan unggahan (file lokal tetap ada)', async () => {
  const bad = { async send() { throw new Error('S3 mati'); } };
  s3.setClient(bad, { PutObjectCommand: Put, GetObjectCommand: Get, DeleteObjectCommand: Del });
  fs.writeFileSync(path.join(storage.UPLOAD_DIR, 'tetap.jpg'), 'x');
  assert.equal(await s3.putFile('uploads', 'tetap.jpg', storage.UPLOAD_DIR), false);
  assert.ok(fs.existsSync(path.join(storage.UPLOAD_DIR, 'tetap.jpg')));
  await s3.del('uploads', 'tetap.jpg'); // tidak melempar error
  s3.setClient(fake, { PutObjectCommand: Put, GetObjectCommand: Get, DeleteObjectCommand: Del });
});
