/**
 * Pengumuman host di layar live.
 * PERINGATAN: database di DATABASE_URL akan DIKOSONGKAN.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const bcrypt = require('bcryptjs');

process.env.NODE_ENV = 'test';
if (!process.env.DATABASE_URL || !/test/.test(process.env.DATABASE_URL)) {
  throw new Error('Set DATABASE_URL ke database khusus test (nama mengandung "test")');
}

const db = require('../src/db');
const { migrate } = require('../src/migrate');
const { createApp } = require('../src/app');
const realtime = require('../src/realtime');

let server;
let base;
let admin;

async function api(method, p, { token, body } = {}) {
  const res = await fetch(base + p, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const A = (method, p, body) => api(method, p, { token: admin, body });
const register = async (name) => {
  const r = await api('POST', '/api/auth/register', { body: { username: name, password: 'rahasia123', displayName: name } });
  return { id: r.body.user.id, token: r.body.accessToken };
};
async function makeHost(name) {
  const h = await register(name);
  await db.query(`UPDATE users SET verified = true WHERE id = $1`, [h.id]);
  await A('PATCH', `/api/admin/users/${h.id}/role`, { role: 'host' });
  await db.query(`UPDATE users SET host_status = 'approved', profile_completed = true, gender = 'female' WHERE id = $1`, [h.id]);
  return h;
}

before(async () => {
  await db.query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
  await migrate();
  const hash = await bcrypt.hash('admin123', 4);
  await db.query(`INSERT INTO users (username, password_hash, display_name, role) VALUES ('admin', $1, 'Admin', 'admin')`, [hash]);
  server = http.createServer(createApp());
  realtime.attach(server);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await api('POST', '/api/auth/login', { body: { login: 'admin', password: 'admin123' } })).body.accessToken;
});

after(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await db.pool.end();
});

const { io: ioClient } = require('socket.io-client');
const login = async (u) => (await api('POST', '/api/auth/login', { body: { login: u, password: 'rahasia123' } })).body.accessToken;


const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

// video dua sisi sintetis: kiri merah penuh, kanan = mask (putih / hitam)
function makeSbs(maskColor) {
  const f = path.join(os.tmpdir(), `sbs-${maskColor}-${Date.now()}.mp4`);
  const r = spawnSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=red:s=64x64:d=1:r=10', '-f', 'lavfi', '-i', `color=c=${maskColor}:s=64x64:d=1:r=10`, '-filter_complex', '[0][1]hstack,format=yuv420p', '-c:v', 'libx264', f]);
  assert.equal(r.status, 0);
  return f;
}
function centerPixel(buf) {
  const f = path.join(os.tmpdir(), `out-${Date.now()}.mp4`);
  fs.writeFileSync(f, buf);
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', f, '-vframes', '1', '-vf', 'scale=2:2', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  const size = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f]).stdout.toString().trim();
  fs.unlinkSync(f);
  return { rgb: [...r.stdout.subarray(0, 3)], size };
}
async function upload(file, query) {
  const fd = new FormData();
  fd.append('file', new Blob([fs.readFileSync(file)], { type: 'video/mp4' }), 'fx.mp4');
  const res = await fetch(`${base}/api/admin/upload-video${query}`, { method: 'POST', headers: { authorization: `Bearer ${admin}` }, body: fd });
  return { status: res.status, body: await res.json().catch(() => null) };
}

test('video efek dua sisi: warna x mask jadi video berlatar hitam setengah lebar', { skip: !hasFfmpeg }, async () => {
  for (const [mask, expectBright] of [['white', true], ['black', false]]) {
    const up = await upload(makeSbs(mask), '?layout=half');
    assert.equal(up.status, 201, JSON.stringify(up.body));
    const name = up.body.url.split('/uploads/')[1];
    const out = fs.readFileSync(path.join(require('../src/lib/storage').UPLOAD_DIR, name));
    const px = centerPixel(out);
    assert.equal(px.size, '64,64');
    if (expectBright) assert.ok(px.rgb[0] > 150 && px.rgb[1] < 80, `merah di mask putih: ${px.rgb}`);
    else assert.ok(px.rgb.every((c) => c < 30), `hitam di mask hitam: ${px.rgb}`);
  }
  // tanpa layout: video apa adanya (lebar penuh)
  const plain = await upload(makeSbs('white'), '');
  const name = plain.body.url.split('/uploads/')[1];
  assert.equal(centerPixel(fs.readFileSync(path.join(require('../src/lib/storage').UPLOAD_DIR, name))).size, '128,64');
});

test('video dua sisi: file bukan video ditolak dan tidak ada sisa file', async () => {
  const f = path.join(os.tmpdir(), 'bukan.mp4');
  fs.writeFileSync(f, Buffer.concat([Buffer.alloc(4), Buffer.from('ftyp'), Buffer.alloc(40, 1)])); // lolos tanda tangan, bukan video sungguhan
  const before = fs.readdirSync(require('../src/lib/storage').UPLOAD_DIR).length;
  const r = await upload(f, '?layout=half');
  assert.ok(r.status === 400, JSON.stringify(r.body));
  assert.equal(fs.readdirSync(require('../src/lib/storage').UPLOAD_DIR).length, before);
});

// format VAP: warna 96x64 di kiri, mask 48x32 (atas) + hitam (bawah) di kanan
function makeVap(maskColor) {
  const f = path.join(os.tmpdir(), `vap-${maskColor}-${Date.now()}.mp4`);
  const r = spawnSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=red:s=96x64:d=1:r=10', '-f', 'lavfi', '-i', `color=c=${maskColor}:s=48x32:d=1:r=10`, '-filter_complex', '[1]pad=48:64:0:0:black[m];[0][m]hstack,format=yuv420p', '-c:v', 'libx264', f]);
  assert.equal(r.status, 0);
  return f;
}
test('video bermask format VAP: mask kecil diperbesar lalu dikalikan warna', { skip: !hasFfmpeg }, async () => {
  for (const [mask, expectBright] of [['white', true], ['black', false]]) {
    const up = await upload(makeVap(mask), '?layout=vap');
    assert.equal(up.status, 201, JSON.stringify(up.body));
    const out = fs.readFileSync(path.join(require('../src/lib/storage').UPLOAD_DIR, up.body.url.split('/uploads/')[1]));
    const px = centerPixel(out);
    assert.equal(px.size, '96,64');
    if (expectBright) assert.ok(px.rgb[0] > 150 && px.rgb[1] < 80, `merah: ${px.rgb}`);
    else assert.ok(px.rgb.every((c) => c < 30), `hitam: ${px.rgb}`);
  }
  assert.equal((await upload(makeVap('white'), '?layout=aneh')).status, 400);
});

// mask di KIRI, warna di kanan (half-r)
test('video bermask half-r: mask kiri, warna kanan', { skip: !hasFfmpeg }, async () => {
  for (const [mask, expectBright] of [['white', true], ['black', false]]) {
    const f = path.join(os.tmpdir(), `halfr-${mask}-${Date.now()}.mp4`);
    const r = spawnSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', `color=c=${mask}:s=64x64:d=1:r=10`, '-f', 'lavfi', '-i', 'color=c=red:s=64x64:d=1:r=10', '-filter_complex', '[0][1]hstack,format=yuv420p', '-c:v', 'libx264', f]);
    assert.equal(r.status, 0);
    const up = await upload(f, '?layout=half-r');
    assert.equal(up.status, 201, JSON.stringify(up.body));
    const out = fs.readFileSync(path.join(require('../src/lib/storage').UPLOAD_DIR, up.body.url.split('/uploads/')[1]));
    const px = centerPixel(out);
    assert.equal(px.size, '64,64');
    if (expectBright) assert.ok(px.rgb[0] > 150 && px.rgb[1] < 80, `merah: ${px.rgb}`);
    else assert.ok(px.rgb.every((c) => c < 30), `hitam: ${px.rgb}`);
  }
});

test('video 50/50: salinan dua sisi disimpan untuk pemutar alpha dan ikut di data gift', { skip: !hasFfmpeg }, async () => {
  const dir = require('../src/lib/storage').UPLOAD_DIR;
  for (const layout of ['half', 'half-r']) {
    const up = await upload(makeSbs('white'), '?layout=' + layout);
    assert.equal(up.status, 201, JSON.stringify(up.body));
    assert.equal(up.body.alphaLayout, layout);
    assert.match(up.body.alphaUrl, /\.alpha\.mp4$/);
    // salinan alpha tetap dua sisi (lebar penuh), versi utama setengah lebar
    assert.equal(centerPixel(fs.readFileSync(path.join(dir, up.body.alphaUrl.split('/uploads/')[1]))).size, '128,64');
    assert.equal(centerPixel(fs.readFileSync(path.join(dir, up.body.url.split('/uploads/')[1]))).size, '64,64');
  }
  // VAP tanpa kotak vapc: tata letak bawaan (warna 2/3 kiri, mask kecil kanan atas)
  const vap = await upload(makeVap('white'), '?layout=vap');
  assert.equal(vap.body.alphaLayout, 'vap:0.0000,0.0000,0.6667,1.0000,0.6667,0.0000,0.3333,0.5000');

  const up = await upload(makeSbs('white'), '?layout=half');
  const g = await A('POST', '/api/admin/gifts', { name: 'Alpha', price: 10, category: 'luxury', animationUrl: up.body.url, animationBlend: true, animationAlphaUrl: up.body.alphaUrl, animationAlphaLayout: 'half' });
  assert.equal(g.status, 201, JSON.stringify(g.body));
  assert.equal(g.body.animationAlphaLayout, 'half');
  const list = await api('GET', '/api/gifts', { token: admin });
  const mine = list.body.find((x) => x.id === g.body.id);
  assert.equal(mine.animationAlphaUrl, up.body.alphaUrl);
  assert.equal((await A('PATCH', `/api/admin/gifts/${g.body.id}`, { animationAlphaLayout: 'aneh' })).status, 400);
  const cleared = await A('PATCH', `/api/admin/gifts/${g.body.id}`, { animationAlphaUrl: '', animationAlphaLayout: '' });
  assert.equal(cleared.body.animationAlphaUrl, null);
  // hapus gift: salinan alpha ikut terhapus
  const g2 = await A('POST', '/api/admin/gifts', { name: 'Alpha2', price: 10, animationUrl: up.body.url, animationAlphaUrl: up.body.alphaUrl, animationAlphaLayout: 'half' });
  await A('DELETE', `/api/admin/gifts/${g2.body.id}`);
  assert.equal(fs.existsSync(path.join(dir, up.body.alphaUrl.split('/uploads/')[1])), false);
});

test('video VAP dengan kotak vapc: posisi warna & mask dibaca dari file', { skip: !hasFfmpeg }, async () => {
  // mask putih 48x64 di KIRI, warna merah 96x64 di kanan (bukan tata letak bawaan)
  const f = path.join(os.tmpdir(), `vapc-${Date.now()}.mp4`);
  const r = spawnSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=white:s=48x64:d=1:r=10', '-f', 'lavfi', '-i', 'color=c=red:s=96x64:d=1:r=10', '-filter_complex', '[0][1]hstack,format=yuv420p', '-c:v', 'libx264', f]);
  assert.equal(r.status, 0);
  const json = Buffer.from(JSON.stringify({ info: { v: 2, f: 10, w: 96, h: 64, fps: 10, videoW: 144, videoH: 64, aFrame: [0, 0, 48, 64], rgbFrame: [48, 0, 96, 64], isVapx: 0, orien: 0 } }));
  const head = Buffer.alloc(8);
  head.writeUInt32BE(json.length + 8, 0);
  head.write('vapc', 4, 'latin1');
  fs.appendFileSync(f, Buffer.concat([head, json]));
  assert.deepEqual(require('../src/lib/alphaVideo').readVapc(f).rgb, [48, 0, 96, 64]);

  const up = await upload(f, '?layout=vap');
  assert.equal(up.status, 201, JSON.stringify(up.body));
  assert.equal(up.body.alphaLayout, 'vap:0.3333,0.0000,0.6667,1.0000,0.0000,0.0000,0.3333,1.0000');
  const dir = require('../src/lib/storage').UPLOAD_DIR;
  const px = centerPixel(fs.readFileSync(path.join(dir, up.body.url.split('/uploads/')[1])));
  assert.equal(px.size, '96,64');
  assert.ok(px.rgb[0] > 150 && px.rgb[1] < 80, `merah penuh (mask putih): ${px.rgb}`);
  const g = await A('POST', '/api/admin/gifts', { name: 'Vap', price: 10, animationUrl: up.body.url, animationAlphaUrl: up.body.alphaUrl, animationAlphaLayout: up.body.alphaLayout });
  assert.equal(g.status, 201, JSON.stringify(g.body));
  assert.equal((await A('PATCH', `/api/admin/gifts/${g.body.id}`, { animationAlphaLayout: 'vap:1,2,3' })).status, 400);
});
