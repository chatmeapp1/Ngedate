const { spawn } = require('child_process');
const fs = require('fs');
const { badRequest } = require('./errors');

/**
 * Video efek bermask diubah jadi satu video berlatar hitam: warna dikalikan mask. Diputar dengan mode blend di app,
 * bagian hitam menjadi transparan. Butuh ffmpeg di server (Termux: pkg install ffmpeg).
 *
 * Tata letak:
 *   half   = warna di separuh kiri, mask hitam-putih di separuh kanan (sama besar)
 *   half-r = kebalikannya: mask hitam-putih di separuh KIRI, warna di separuh kanan
 *   vap  = warna di 2/3 kiri, mask berukuran setengah di kanan atas (format VAP / Baobab; sisa kanan bawah diabaikan)
 */
const LAYOUTS = ['half', 'half-r', 'vap'];
// Batasi lebar hasil agar ringan di server kecil dan di HP (mis. t3.micro)
const CAP = "scale='min(720,iw)':-2";
const even = (n) => Math.max(2, Math.floor(n / 2) * 2);

function run(cmd, args, { capture = false, timeout = 180_000 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', capture ? 'pipe' : 'ignore', 'pipe'] });
    let out = '';
    let err = '';
    if (capture) p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err = (err + d).slice(-400); });
    const timer = setTimeout(() => p.kill('SIGKILL'), timeout);
    p.on('error', (e) => {
      clearTimeout(timer);
      reject(e.code === 'ENOENT' ? badRequest('Server belum punya ffmpeg. Di Termux jalankan: pkg install ffmpeg', 'NO_FFMPEG') : e);
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(Object.assign(new Error(err || `exit ${code}`), { exitCode: code }));
      resolve(out);
    });
  });
}

async function probe(file) {
  const out = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { capture: true, timeout: 20_000 });
  const [w, h] = out.trim().split(',').map(Number);
  if (!(w > 0 && h > 0)) throw badRequest('Video tidak bisa dibaca', 'CONVERT_FAILED');
  return { w, h };
}

/**
 * File VAP (Tencent) menyimpan posisi warna (rgbFrame) dan mask (aFrame) di kotak MP4 "vapc" berisi JSON.
 * Null bila tidak ada / tidak terbaca.
 */
function readVapc(file) {
  try {
    const buf = fs.readFileSync(file);
    let at = buf.indexOf('vapc');
    while (at >= 4) {
      const size = buf.readUInt32BE(at - 4);
      if (size > 8 && size < 65536 && at - 4 + size <= buf.length) {
        const txt = buf.subarray(at + 4, at - 4 + size).toString('utf8');
        const j = JSON.parse(txt.slice(txt.indexOf('{'), txt.lastIndexOf('}') + 1));
        const info = j.info || j;
        const ok = (r) => Array.isArray(r) && r.length === 4 && r.every((n) => Number.isFinite(n) && n >= 0) && r[2] > 0 && r[3] > 0;
        if (ok(info.rgbFrame) && ok(info.aFrame)) return { rgb: info.rgbFrame.map(Number), a: info.aFrame.map(Number), w: Number(info.videoW) || 0, h: Number(info.videoH) || 0 };
      }
      at = buf.indexOf('vapc', at + 4);
    }
  } catch {
    /* bukan VAP */
  }
  return null;
}

/** Kotak warna (c) dan mask (m) dalam piksel video [x, y, w, h]. */
function rectsFor(layout, w, h, vap) {
  if (layout === 'vap') {
    if (vap) {
      // koordinat vapc mengacu ke videoW x videoH; sesuaikan bila video aslinya beda ukuran
      const sx = vap.w > 0 ? w / vap.w : 1;
      const sy = vap.h > 0 ? h / vap.h : 1;
      const sc = (r) => [r[0] * sx, r[1] * sy, r[2] * sx, r[3] * sy];
      const c = sc(vap.rgb);
      const m = sc(vap.a);
      if (c[0] + c[2] <= w + 1 && c[1] + c[3] <= h + 1 && m[0] + m[2] <= w + 1 && m[1] + m[3] <= h + 1) return { c, m };
    }
    // tanpa vapc: warna 2/3 kiri, mask setengah ukuran di pojok kanan atas
    const cw = (w * 2) / 3;
    return { c: [0, 0, cw, h], m: [cw, 0, cw / 2, h / 2] };
  }
  const half = w / 2;
  return layout === 'half-r' ? { c: [half, 0, half, h], m: [0, 0, half, h] } : { c: [0, 0, half, h], m: [half, 0, half, h] };
}

function filterFor(layout, w, h, vap) {
  const { c, m } = rectsFor(layout, w, h, vap);
  const cw = even(c[2]);
  const ch = even(c[3]);
  const crop = (r, rw, rh) => `crop=${rw}:${rh}:${Math.floor(r[0])}:${Math.floor(r[1])}`;
  return (
    `[0:v]${crop(c, cw, ch)},format=gbrp[c];` +
    `[0:v]${crop(m, even(m[2]), even(m[3]))},scale=${cw}:${ch}:flags=bicubic,format=gray,format=gbrp[m];` +
    `[c][m]blend=all_mode=multiply,${CAP},format=yuv420p[v]`
  );
}

/**
 * Tata letak untuk pemutar alpha di app: 'half' / 'half-r', atau 'vap:cx,cy,cw,ch,mx,my,mw,mh'
 * (pecahan 0..1 dari ukuran video, sehingga tetap benar setelah video diperkecil).
 */
async function alphaLayoutFor(file, layout) {
  if (layout === 'half' || layout === 'half-r') return layout;
  const { w, h } = await probe(file);
  const { c, m } = rectsFor(layout, w, h, readVapc(file));
  const f = (r) => [r[0] / w, r[1] / h, r[2] / w, r[3] / h].map((n) => Math.min(1, Math.max(0, n)).toFixed(4));
  return 'vap:' + [...f(c), ...f(m)].join(',');
}

async function convertAlpha(file, layout = 'half') {
  if (!LAYOUTS.includes(layout)) throw badRequest('Tata letak video tidak dikenal');
  const out = `${file}.conv.mp4`;
  try {
    const { w, h } = await probe(file);
    await run('ffmpeg', ['-y', '-i', file, '-filter_complex', filterFor(layout, w, h, layout === 'vap' ? readVapc(file) : null), '-map', '[v]', '-map', '0:a:0?', '-c:a', 'aac', '-b:a', '96k', '-threads', '2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-movflags', '+faststart', out]);
    await fs.promises.rename(out, file);
  } catch (e) {
    await fs.promises.unlink(out).catch(() => {});
    if (e.code === 'NO_FFMPEG' || e.status === 400) throw e;
    console.error('[alphaVideo] konversi gagal:', layout, e.exitCode ?? e.signal ?? '', String(e.message).slice(-400));
    throw badRequest('Video bermask tidak bisa diproses. Pastikan MP4 H.264 dan tata letaknya sesuai pilihan.', 'CONVERT_FAILED');
  }
}

/**
 * Salinan video apa adanya (hanya diperkecil maks lebar 1080 dan dijadikan H.264 + faststart) untuk pemutar alpha
 * di app: warna dan mask digabung di GPU sehingga transparan murni. Gagal = false (gift tetap memakai versi berlatar hitam).
 */
async function packAlpha(file, out) {
  try {
    await run('ffmpeg', ['-y', '-i', file, '-vf', "scale='min(1080,iw)':-2,format=yuv420p", '-map', '0:v:0', '-map', '0:a:0?', '-c:a', 'aac', '-b:a', '96k', '-threads', '2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-movflags', '+faststart', out]);
    return true;
  } catch (e) {
    await fs.promises.unlink(out).catch(() => {});
    console.error('[alphaVideo] salinan alpha gagal:', e.exitCode ?? e.signal ?? '', String(e.message).slice(-300));
    return false;
  }
}

module.exports = { convertAlpha, packAlpha, alphaLayoutFor, readVapc, LAYOUTS, ALPHA_LAYOUTS: ['half', 'half-r', 'vap'] };
