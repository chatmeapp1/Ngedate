const { spawn } = require('child_process');
const fs = require('fs');
const { badRequest } = require('./errors');

/**
 * Video efek "dua sisi" (gambar warna di kiri, mask hitam-putih di kanan; putih = tampil) diubah jadi satu video
 * berlatar hitam: warna dikalikan mask. Diputar dengan mode blend di app, bagian hitam menjadi transparan.
 * Butuh ffmpeg di server (Termux: pkg install ffmpeg).
 */
function convertSideBySide(file) {
  const out = `${file}.conv.mp4`;
  const filter =
    '[0:v]crop=trunc(iw/4)*2:ih:0:0,format=gbrp[c];' +
    '[0:v]crop=trunc(iw/4)*2:ih:trunc(iw/4)*2:0,format=gray,format=gbrp[m];' +
    '[c][m]blend=all_mode=multiply,format=yuv420p[v]';
  const args = ['-y', '-i', file, '-filter_complex', filter, '-map', '[v]', '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-movflags', '+faststart', out];
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-400); });
    const timer = setTimeout(() => p.kill('SIGKILL'), 90_000);
    p.on('error', (e) => {
      clearTimeout(timer);
      reject(e.code === 'ENOENT' ? badRequest('Server belum punya ffmpeg. Di Termux jalankan: pkg install ffmpeg', 'NO_FFMPEG') : e);
    });
    p.on('close', async (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        await fs.promises.unlink(out).catch(() => {});
        return reject(badRequest('Video dua sisi tidak bisa diproses. Pastikan MP4 H.264 dengan warna di kiri dan mask di kanan.', 'CONVERT_FAILED'));
      }
      try {
        await fs.promises.rename(out, file);
        resolve();
      } catch (e) {
        reject(e);
      }
    });
  });
}

module.exports = { convertSideBySide };
