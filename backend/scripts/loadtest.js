#!/usr/bin/env node
/**
 * Tes beban Amora: banyak penonton live tersambung lewat socket.io, sebagian mengirim chat.
 *
 * Dijalankan DI SERVER (butuh .env backend untuk JWT_SECRET dan DATABASE_URL), dari folder backend:
 *
 *   node scripts/loadtest.js --live <id siaran> --viewers 200 --senders 20 --duration 60
 *   node scripts/loadtest.js --cleanup            # hapus akun tes (username lt_*)
 *
 * Opsi:
 *   --live <id>       id siaran ATAU id host yang sedang LIVE (wajib). Room tidak boleh terkunci tiket.
 *   --viewers <n>     jumlah penonton tersambung (default 100)
 *   --senders <n>     dari penonton itu, berapa yang mengirim chat tiap ~2 detik (default 10)
 *   --duration <dt>   lama tes setelah semua tersambung, detik (default 60)
 *   --ramp <dt>       sambungan dibuka bertahap selama sekian detik (default 10)
 *   --url <url>       alamat server (default http://localhost:<PORT>)
 *   --cleanup         hapus akun tes lalu keluar
 *
 * Yang dilakukan: membuat akun tes `lt_<n>` (tanpa password yang bisa dipakai login), menandatangani token
 * dengan JWT_SECRET server, lalu mengukur: waktu sambung, waktu masuk room, jeda chat sampai diterima
 * penonton lain (p50/p95/p99), pesan yang hilang, dan jeda GET /api/live. Pantau `pm2 monit` atau `htop`
 * di jendela lain untuk CPU dan RAM selama tes.
 *
 * Catatan: chat uji akan tampil di room itu. Jalankan di server uji / saat sepi. Batas chat server 1 pesan
 * per 1,2 detik per pengguna, jadi pesan yang ditolak 429 dihitung terpisah (bukan kegagalan server).
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { io } = require('socket.io-client');

const args = (() => {
  const a = process.argv.slice(2);
  const o = {};
  for (let i = 0; i < a.length; i++) {
    if (!a[i].startsWith('--')) continue;
    const k = a[i].slice(2);
    if (a[i + 1] === undefined || a[i + 1].startsWith('--')) o[k] = true;
    else o[k] = a[++i];
  }
  return o;
})();

const db = require('../src/db');
const tokens = require('../src/lib/tokens');
const config = require('../src/config');

const PREFIX = 'lt_';
const num = (v, d) => (v === undefined || v === true || !Number.isFinite(Number(v)) ? d : Number(v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (arr, p) => {
  if (!arr.length) return NaN;
  const s = [...arr].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};
const fmt = (n) => (Number.isFinite(n) ? `${Math.round(n)} ms` : '-');

async function cleanup() {
  const r = await db.query(`DELETE FROM users WHERE username LIKE $1 RETURNING id`, [PREFIX.replace('_', '\\_') + '%']).catch((e) => {
    console.error('Gagal menghapus akun tes:', e.message);
    return null;
  });
  if (r) console.log(`Akun tes dihapus: ${r.rowCount}`);
}

async function ensureUsers(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const username = `${PREFIX}${i}`;
    const { rows } = await db.query(
      `INSERT INTO users (username, password_hash, display_name, role)
       VALUES ($1, 'x', $2, 'user')
       ON CONFLICT (username) DO UPDATE SET username = EXCLUDED.username
       RETURNING id, role`,
      [username, `Tes ${i}`]
    );
    out.push({ id: Number(rows[0].id), role: rows[0].role, token: tokens.signAccessToken(rows[0]) });
  }
  return out;
}

// Isi pesan tanpa angka (filter nomor HP menolak angka): urutan dikodekan jadi huruf a-j
const encodeSeq = (n) => String(n).split('').map((d) => 'abcdefghij'[Number(d)]).join('');
const decodeSeq = (s) => Number(s.split('').map((c) => 'abcdefghij'.indexOf(c)).join(''));

async function main() {
  if (args.cleanup) {
    await cleanup();
    await db.pool.end();
    return;
  }
  const given = num(args.live, 0);
  if (!given) {
    console.error('Wajib: --live <id siaran yang sedang live>. Contoh: node scripts/loadtest.js --live 12 --viewers 200');
    process.exit(1);
  }
  // Terima id siaran ATAU id host (id yang tampil di tautan share): cari siaran yang sedang berjalan
  const found = await db.query(
    `SELECT s.id, s.host_id, s.status, s.ticket_gift_id, u.display_name
       FROM live_streams s JOIN users u ON u.id = s.host_id
      WHERE s.id = $1 OR (s.host_id = $1 AND s.status <> 'ended')
      ORDER BY (s.id = $1) DESC, s.id DESC LIMIT 1`,
    [given]
  );
  const stream = found.rows[0];
  if (!stream) {
    console.error(`Tidak ada siaran dengan id ${given}, dan tidak ada host ${given} yang sedang live. Pastikan siaran sedang berjalan.`);
    process.exit(1);
  }
  if (stream.status === 'ended') {
    console.error(`Siaran ${stream.id} sudah berakhir. Mulai live dulu, lalu jalankan tes lagi.`);
    process.exit(1);
  }
  if (stream.ticket_gift_id) {
    console.error(`Siaran ${stream.id} terkunci (room tiket): penonton uji akan ditolak. Buka kunci room dulu.`);
    process.exit(1);
  }
  const liveId = Number(stream.id);
  if (liveId !== given) console.log(`Id ${given} adalah id host ${stream.display_name}; siaran yang dipakai: ${liveId}`);
  const viewers = Math.max(1, num(args.viewers, 100));
  const senders = Math.min(viewers, Math.max(0, num(args.senders, 10)));
  const duration = Math.max(5, num(args.duration, 60));
  const ramp = Math.max(0, num(args.ramp, 10));
  const url = String(args.url || `http://localhost:${config.port}`);

  console.log(`Tes beban → ${url}  siaran=${liveId}  penonton=${viewers}  pengirim=${senders}  durasi=${duration}s  ramp=${ramp}s`);
  const cpuStart = process.cpuUsage();
  const users = await ensureUsers(viewers);
  console.log(`Akun tes siap: ${users.length}`);

  const stats = { connectFail: 0, joinFail: 0, chatOk: 0, chatTooFast: 0, chatErr: 0, errors: new Map() };
  const connectMs = [];
  const joinMs = [];
  const latency = [];
  const sentAt = new Map(); // seq -> waktu kirim
  const received = new Map(); // seq -> berapa penerima
  let seq = 0;
  let sockets = [];
  let stopping = false;

  const noteErr = (k) => stats.errors.set(k, (stats.errors.get(k) || 0) + 1);

  // Hubungkan bertahap
  await Promise.all(
    users.map(async (u, i) => {
      await sleep(ramp ? (ramp * 1000 * i) / users.length : 0);
      const t0 = Date.now();
      const s = io(url, { auth: { token: u.token }, transports: ['websocket'], reconnection: false, timeout: 15_000 });
      u.socket = s;
      sockets.push(s);
      await new Promise((resolve) => {
        s.once('connect', () => {
          connectMs.push(Date.now() - t0);
          const j0 = Date.now();
          s.emit('live:join', { id: liveId, fresh: false }, (ack) => {
            if (ack && ack.ok) joinMs.push(Date.now() - j0);
            else {
              stats.joinFail++;
              noteErr('join ditolak');
            }
            resolve();
          });
          setTimeout(resolve, 15_000);
        });
        s.once('connect_error', (e) => {
          stats.connectFail++;
          noteErr('connect: ' + e.message);
          resolve();
        });
      });
      s.on('live:chat', ({ message }) => {
        const m = message && /^lt([a-j]+)$/.exec(message.body || '');
        if (!m) return;
        const n = decodeSeq(m[1]);
        const t = sentAt.get(n);
        if (t) {
          latency.push(Date.now() - t);
          received.set(n, (received.get(n) || 0) + 1);
        }
      });
      s.on('disconnect', (why) => {
        if (!stopping) noteErr('terputus: ' + why);
      });
    })
  );
  const connected = sockets.filter((s) => s.connected).length;
  console.log(`Tersambung: ${connected}/${viewers}  (gagal sambung ${stats.connectFail}, gagal masuk room ${stats.joinFail})`);

  // HTTP probe GET /api/live sementara tes berjalan
  const httpMs = [];
  let httpFail = 0;
  const probeToken = users[0].token;
  const probe = (async () => {
    const end = Date.now() + duration * 1000;
    while (Date.now() < end) {
      const t0 = Date.now();
      try {
        const r = await fetch(`${url}/api/live`, { headers: { authorization: `Bearer ${probeToken}` } });
        if (r.ok) httpMs.push(Date.now() - t0);
        else httpFail++;
        await r.arrayBuffer();
      } catch {
        httpFail++;
      }
      await sleep(250);
    }
  })();

  // Pengirim chat: tiap ~2 detik per pengirim
  const sendLoops = users.slice(0, senders).map(async (u, i) => {
    await sleep(Math.random() * 2000);
    const end = Date.now() + duration * 1000;
    while (Date.now() < end) {
      const n = ++seq;
      sentAt.set(n, Date.now());
      try {
        const r = await fetch(`${url}/api/live/${liveId}/chat`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${u.token}` },
          body: JSON.stringify({ body: `lt${encodeSeq(n)}` }),
        });
        if (r.status === 201) stats.chatOk++;
        else if (r.status === 429) stats.chatTooFast++;
        else {
          stats.chatErr++;
          const body = await r.json().catch(() => ({}));
          noteErr(`chat ${r.status} ${body.code || body.error || ''}`.trim());
        }
        await r.arrayBuffer().catch(() => {});
      } catch (e) {
        stats.chatErr++;
        noteErr('chat: ' + e.message);
      }
      await sleep(1800 + Math.random() * 600);
    }
  });

  await Promise.all([probe, ...sendLoops]);
  await sleep(1500); // tunggu pesan terakhir sampai

  // Pesan yang tidak sampai ke semua penonton tersambung
  const expected = stats.chatOk * connected;
  const got = [...received.values()].reduce((a, b) => a + b, 0);
  const lost = Math.max(0, expected - got);

  stopping = true;
  for (const s of sockets) s.disconnect();
  const cpu = process.cpuUsage(cpuStart);

  console.log('\n===== HASIL =====');
  console.log(`Sambungan   : ${connected}/${viewers} berhasil  | p50 ${fmt(pct(connectMs, 50))}  p95 ${fmt(pct(connectMs, 95))}  p99 ${fmt(pct(connectMs, 99))}`);
  console.log(`Masuk room  : ${joinMs.length}/${connected}  | p50 ${fmt(pct(joinMs, 50))}  p95 ${fmt(pct(joinMs, 95))}  p99 ${fmt(pct(joinMs, 99))}`);
  console.log(`Chat dikirim: ${stats.chatOk} berhasil, ${stats.chatTooFast} ditolak 429 (terlalu cepat), ${stats.chatErr} error`);
  console.log(`Chat sampai : ${got}/${expected} salinan diterima (${expected ? ((got / expected) * 100).toFixed(1) : '-'}%), hilang ${lost}`);
  console.log(`Jeda chat   : p50 ${fmt(pct(latency, 50))}  p95 ${fmt(pct(latency, 95))}  p99 ${fmt(pct(latency, 99))}  maks ${fmt(latency.reduce((a, b) => Math.max(a, b), 0))}`);
  console.log(`GET /api/live: ${httpMs.length} ok, ${httpFail} gagal | p50 ${fmt(pct(httpMs, 50))}  p95 ${fmt(pct(httpMs, 95))}  p99 ${fmt(pct(httpMs, 99))}`);
  console.log(`CPU skrip tes: ${((cpu.user + cpu.system) / 1e6).toFixed(1)}s (jika mendekati durasi, mesin penguji ikut jenuh)`);
  if (stats.errors.size) {
    console.log('Error:');
    for (const [k, v] of stats.errors) console.log(`  ${v}x ${k}`);
  }

  // Penilaian sederhana
  const p95chat = pct(latency, 95);
  const bad = [];
  if (connected < viewers) bad.push('ada penonton yang gagal tersambung');
  if (lost > 0) bad.push('ada chat yang tidak sampai');
  if (p95chat > 1000) bad.push('jeda chat p95 di atas 1 detik');
  if (pct(httpMs, 95) > 1000) bad.push('GET /api/live p95 di atas 1 detik');
  console.log(`\nPenilaian: ${bad.length ? 'PERLU PERHATIAN → ' + bad.join('; ') : 'LOLOS pada beban ini'}`);
  console.log('Hapus akun tes dengan: node scripts/loadtest.js --cleanup');
  await db.pool.end();
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
