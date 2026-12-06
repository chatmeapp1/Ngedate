#!/usr/bin/env node
/**
 * Siaran host palsu untuk menguji Lucky Gift / gift lain tanpa host sungguhan.
 * Membuat (sekali) akun host "hostuji" dan satu siaran live yang terus dijaga hidup.
 * Video kosong (tidak ada yang menyiarkan), tetapi penonton bisa masuk, mengirim gift, dan menang Lucky.
 *
 * Jalankan di server:  cd ~/ngedate/backend && node scripts/fake-live.js
 * Berhenti: Ctrl+C (siaran diakhiri dan hilang dari daftar). Opsi:  --stop  mengakhiri siaran uji yang tertinggal.
 * Catatan: gift yang dikirim memakai koin sungguhan penguji dan diamond-nya masuk ke akun hostuji.
 * Siaran ikut berakhir otomatis bila melewati batas durasi live (Pengaturan -> Aturan live).
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../src/db');
const { migrate } = require('../src/migrate');
const live = require('../src/services/live');

const USERNAME = 'hostuji';

async function hostId() {
  const { rows } = await db.query(`SELECT id FROM users WHERE username = $1`, [USERNAME]);
  if (rows.length) return Number(rows[0].id);
  // Kata sandi acak: akun ini tidak dipakai untuk login
  const hash = await bcrypt.hash(crypto.randomBytes(16).toString('hex'), 10);
  const r = await db.query(
    `INSERT INTO users (username, password_hash, display_name, role, status, host_status, profile_completed, gender, verified)
     VALUES ($1, $2, 'Host Uji Lucky', 'host', 'active', 'approved', true, 'female', true) RETURNING id`,
    [USERNAME, hash]
  );
  return Number(r.rows[0].id);
}

async function endActive(id) {
  const { rows } = await db.query(`SELECT id FROM live_streams WHERE host_id = $1 AND status <> 'ended'`, [id]);
  for (const r of rows) await live.end(Number(r.id), 'host');
  return rows.length;
}

async function main() {
  await migrate();
  const id = await hostId();
  if (process.argv.includes('--stop')) {
    console.log(`[fake-live] ${await endActive(id)} siaran uji diakhiri`);
    await db.pool.end();
    return;
  }
  await endActive(id);
  const s = await live.start(id, 'Uji coba Lucky Gift');
  const sid = Number(s.id);
  await db.query(`UPDATE live_streams SET status = 'live', started_at = now(), last_beat_at = now(), disconnected_at = NULL WHERE id = $1`, [sid]);
  console.log(`[fake-live] siaran uji hidup: id ${sid}, host "Host Uji Lucky" (ID ${id}). Tekan Ctrl+C untuk mengakhiri.`);

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    await live.end(sid, 'host').catch(() => {});
    console.log('[fake-live] siaran uji diakhiri');
    await db.pool.end();
    process.exit(0);
  };
  const timer = setInterval(async () => {
    try {
      const r = await db.query(`UPDATE live_streams SET last_beat_at = now() WHERE id = $1 AND status <> 'ended' RETURNING id`, [sid]);
      if (!r.rows.length) {
        console.log('[fake-live] siaran sudah diakhiri sistem (batas durasi atau pemeriksaan kehadiran)');
        await stop();
      }
    } catch (e) {
      console.warn('[fake-live]', e.message);
    }
  }, 5000);
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
