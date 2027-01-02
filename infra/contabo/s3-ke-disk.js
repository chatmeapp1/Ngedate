/**
 * Dijalankan di server LAMA (EC2, yang punya IAM Role): unduh file di bucket S3 yang belum ada di disk,
 * supaya semua foto & media privat ikut terbawa ke server baru. Tidak menghapus apa pun.
 * Pakai: cd ~/ngedate/backend && node ../infra/contabo/s3-ke-disk.js
 */
const fs = require('fs');
const path = require('path');
const backend = path.resolve(__dirname, '..', '..', 'backend');
require(path.join(backend, 'node_modules', 'dotenv')).config({ path: path.join(backend, '.env') });
const { S3Client, ListObjectsV2Command, GetObjectCommand } = require(path.join(backend, 'node_modules', '@aws-sdk', 'client-s3'));

const bucket = (process.env.MEDIA_S3_BUCKET || '').trim();
if (!bucket) { console.log('MEDIA_S3_BUCKET kosong, tidak ada yang perlu diunduh.'); process.exit(0); }
const uploadDir = path.resolve(process.env.UPLOAD_DIR || path.join(backend, 'uploads'));
const privateDir = path.resolve(process.env.PRIVATE_DIR || path.join(uploadDir, '..', 'private-media'));
const dirs = { uploads: uploadDir, private: privateDir };
const s3 = new S3Client({ region: process.env.AWS_REGION || 'ap-southeast-1' });

(async () => {
  let token;
  let got = 0;
  let had = 0;
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }));
    for (const o of page.Contents || []) {
      const [kind, name] = o.Key.split('/');
      const dir = dirs[kind];
      if (!dir || !name || !/^[\w.-]+$/.test(name)) continue;
      const file = path.join(dir, name);
      if (fs.existsSync(file)) { had++; continue; }
      fs.mkdirSync(dir, { recursive: true });
      const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: o.Key }));
      const chunks = [];
      for await (const c of res.Body) chunks.push(c);
      fs.writeFileSync(file, Buffer.concat(chunks));
      got++;
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  console.log(`S3: ${got} file diunduh, ${had} file sudah ada di disk.`);
})().catch((e) => { console.error('Gagal membaca S3:', e.message); process.exit(1); });
