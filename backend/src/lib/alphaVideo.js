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

function filterFor(layout, w, h) {
  if (layout === 'vap') {
    const cw = even((w * 2) / 3);
    const ch = even(h);
    // mask persis setengah ukuran warna (cw/2 x ch/2) di pojok kanan atas, sisanya (mis. watermark) diabaikan
    const mw = cw / 2;
    const mh = ch / 2;
    return (
      `[0:v]crop=${cw}:${ch}:0:0,format=gbrp[c];` +
      `[0:v]crop=${mw}:${mh}:${cw}:0,scale=${cw}:${ch}:flags=bicubic,format=gray,format=gbrp[m];` +
      `[c][m]blend=all_mode=multiply,${CAP},format=yuv420p[v]`
    );
  }
  const cw = even(w / 2);
  const ch = even(h);
  const colorX = layout === 'half-r' ? cw : 0;
  const maskX = layout === 'half-r' ? 0 : cw;
  return (
    `[0:v]crop=${cw}:${ch}:${colorX}:0,format=gbrp[c];` +
    `[0:v]crop=${cw}:${ch}:${maskX}:0,format=gray,format=gbrp[m];` +
    `[c][m]blend=all_mode=multiply,${CAP},format=yuv420p[v]`
  );
}

async function convertAlpha(file, layout = 'half') {
  if (!LAYOUTS.includes(layout)) throw badRequest('Tata letak video tidak dikenal');
  const out = `${file}.conv.mp4`;
  try {
    const { w, h } = await probe(file);
    await run('ffmpeg', ['-y', '-i', file, '-filter_complex', filterFor(layout, w, h), '-map', '[v]', '-map', '0:a:0?', '-c:a', 'aac', '-b:a', '96k', '-threads', '2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-movflags', '+faststart', out]);
    await fs.promises.rename(out, file);
  } catch (e) {
    await fs.promises.unlink(out).catch(() => {});
    if (e.code === 'NO_FFMPEG' || e.status === 400) throw e;
    console.error('[alphaVideo] konversi gagal:', layout, e.exitCode ?? e.signal ?? '', String(e.message).slice(-400));
    throw badRequest('Video bermask tidak bisa diproses. Pastikan MP4 H.264 dan tata letaknya sesuai pilihan.', 'CONVERT_FAILED');
  }
}

/**
 * Salinan video dua sisi apa adanya (hanya diperkecil maks lebar 1080 dan dijadikan H.264 + faststart) untuk pemutar alpha
 * di app: warna dan mask digabung di GPU sehingga transparan murni. Gagal = null (gift tetap memakai versi berlatar hitam).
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

module.exports = { convertAlpha, packAlpha, LAYOUTS, ALPHA_LAYOUTS: ['half', 'half-r'] };
