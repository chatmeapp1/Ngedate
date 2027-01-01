const db = require('../db');
const wallet = require('./wallet');
const realtime = require('../realtime');
const { notify } = require('./notifications');
const { currentMargin } = require('./economy');
const { getSettings } = require('./settings');
const { notFound, badRequest } = require('../lib/errors');

/**
 * Gaji pokok host (program per host, ditambahkan admin). Per MINGGU (Senin-Minggu, WIB), host dibayar OTOMATIS
 * sebesar `reward` diamond bila semuanya terpenuhi:
 *   - online di app >= minutes_per_day menit pada >= days_required hari yang berbeda
 *   - penghasilan diamond dari pesan chat + gift minggu ini >= income_target
 * Waktu online dicatat saat koneksi realtime host terbuka (app dibuka di layar depan).
 *
 * Penghasilan yang dihitung: diamond dari chat + gift yang diperoleh SEJAK host didaftarkan (enrolled_at) pada minggu ini.
 * Penghasilan sebelum didaftarkan tidak ikut terhitung. Penarikan (withdraw) sesudah didaftarkan TIDAK mengurangi
 * progres: diamond yang sudah menjadi progres tetap terhitung walau kemudian ditarik.
 */
const TODAY_SQL = `(now() AT TIME ZONE 'Asia/Jakarta')::date`;
const WEEK_SQL = `date_trunc('week', now() AT TIME ZONE 'Asia/Jakarta')::date`;
const INCOME_REASONS = `('chat_income', 'gift_income')`;
// Awal hitungan: Senin 00:00 WIB minggu ini, atau saat host didaftarkan bila lebih baru
const START_SQL = `GREATEST((date_trunc('week', now() AT TIME ZONE 'Asia/Jakarta')) AT TIME ZONE 'Asia/Jakarta', s.enrolled_at)`;

/**
 * Host yang waktunya dihitung sekarang. Pengaturan salary_require_live = 1 (bawaan): hanya host yang sedang SIARAN LIVE
 * (status live dan tidak terputus). 0: host yang online di app (jalur lama).
 */
async function countedHostIds() {
  const s = await getSettings(db);
  if (Number(s.salary_require_live) === 1) {
    const { rows } = await db.query(`SELECT host_id FROM live_streams WHERE status = 'live' AND disconnected_at IS NULL`);
    return rows.map((r) => Number(r.host_id));
  }
  return realtime.onlineUserIds();
}

/** Tambah detik untuk host program yang sedang dihitung (live atau online). Dipanggil tiap beberapa detik oleh job. */
async function tick(seconds, onlineIds) {
  if (onlineIds === undefined) onlineIds = await countedHostIds();
  if (!onlineIds.length) return 0;
  const { rowCount } = await db.query(
    `INSERT INTO host_online_daily (host_id, day, seconds)
     SELECT host_id, ${TODAY_SQL}, $2 FROM host_salary WHERE active AND host_id = ANY($1::bigint[])
     ON CONFLICT (host_id, day) DO UPDATE SET seconds = host_online_daily.seconds + EXCLUDED.seconds`,
    [onlineIds, seconds]
  );
  return rowCount;
}

async function progress(client, hostId) {
  const { rows } = await client.query(
    `SELECT s.*, ${WEEK_SQL}::text AS week_start,
       EXTRACT(EPOCH FROM (${WEEK_SQL}::timestamp + interval '7 days') - (now() AT TIME ZONE 'Asia/Jakarta'))::int AS week_ends_in,
       EXTRACT(EPOCH FROM (date_trunc('day', now() AT TIME ZONE 'Asia/Jakarta') + interval '1 day') - (now() AT TIME ZONE 'Asia/Jakarta'))::int AS day_ends_in,
       COALESCE((SELECT seconds FROM host_online_daily WHERE host_id = s.host_id AND day = ${TODAY_SQL}), 0) AS today_seconds,
       (SELECT COUNT(*) FROM host_online_daily d WHERE d.host_id = s.host_id AND d.day >= ${WEEK_SQL}
          AND d.seconds >= s.minutes_per_day * 60)::int AS valid_days,
       (SELECT COALESCE(SUM(l.amount), 0) FROM ledger l WHERE l.user_id = s.host_id AND l.currency = 'diamond' AND l.amount > 0
          AND l.reason IN ${INCOME_REASONS} AND l.created_at >= ${START_SQL})::bigint AS income,
       (SELECT created_at FROM host_salary_payouts p WHERE p.host_id = s.host_id AND p.week_start = ${WEEK_SQL}) AS paid_at
     FROM host_salary s WHERE s.host_id = $1`,
    [hostId]
  );
  return rows[0] || null;
}

const mapProgress = (r) => ({
  enrolled: true,
  active: r.active,
  level: r.level || null,
  minutesPerDay: r.minutes_per_day,
  daysRequired: r.days_required,
  incomeTarget: r.income_target,
  reward: r.reward,
  todayMinutes: Math.floor(Number(r.today_seconds) / 60),
  validDays: Math.min(r.valid_days, r.days_required),
  income: Number(r.income),
  weekStart: r.week_start,
  weekEndsIn: r.week_ends_in,
  dayEndsIn: r.day_ends_in, // detik sampai pergantian hari 00:00 WIB (menit online harian mulai dari 0 lagi)
  paid: !!r.paid_at,
  paidAt: r.paid_at,
  met: r.valid_days >= r.days_required && Number(r.income) >= r.income_target,
});

/** Status untuk layar host. enrolled=false jika host tidak ikut program. */
async function status(client, hostId) {
  const r = await progress(client, hostId);
  if (!r || !r.active) return { enrolled: false };
  const s = await getSettings(client);
  let lv = { levels: [] };
  if (r.level) {
    const { rows } = await client.query(`SELECT * FROM salary_levels ORDER BY rank`);
    const me = rows.find((l) => l.code === r.level);
    lv = {
      levels: rows.map(mapLevel),
      upLevel: me ? (rows.find((l) => l.rank === me.rank + 1) || {}).code || null : null,
      downLevel: me ? (rows.find((l) => l.rank === me.rank - 1) || {}).code || null : null,
    };
  }
  return { ...mapProgress(r), basis: Number(s.salary_require_live) === 1 ? 'live' : 'online', ...lv };
}

/** Bayar otomatis bila syarat minggu ini terpenuhi dan belum dibayar. Mengembalikan jumlah yang dibayar (0 jika tidak). */
async function evaluate(hostId) {
  const paid = await db.tx(async (client) => {
    await client.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [hostId]);
    const r = await progress(client, hostId);
    if (!r || !r.active || r.paid_at) return 0;
    const m = mapProgress(r);
    if (!m.met) return 0;
    const ins = await client.query(
      `INSERT INTO host_salary_payouts (host_id, week_start, reward) VALUES ($1, ${WEEK_SQL}, $2) ON CONFLICT DO NOTHING`,
      [hostId, r.reward]
    );
    if (!ins.rowCount) return 0;
    if (r.reward > 0) await wallet.creditDiamonds(client, hostId, r.reward, 'salary_reward', { type: 'salary', note: r.week_start });
    return r.reward;
  });
  if (paid > 0) {
    await notify(hostId, 'salary', 'Gaji pokok diterima', `${paid.toLocaleString('id-ID')} diamond gaji pokok minggu ini sudah masuk ke saldo kamu.`);
    const b = await wallet.balances(db, hostId);
    if (b) realtime.emitTo(hostId, 'wallet:update', b);
  }
  return paid;
}

/** Periksa semua host program (job berkala), supaya host yang sedang offline pun tetap dibayar. */
async function sweep() {
  const { rows } = await db.query(`SELECT host_id FROM host_salary WHERE active`);
  let total = 0;
  for (const r of rows) total += (await evaluate(Number(r.host_id))) > 0 ? 1 : 0;
  return total;
}

// ---------------- Admin ----------------
const clampInt = (n, name, min, max) => {
  const x = Number(n);
  if (!Number.isInteger(x) || x < min || x > max) throw badRequest(`${name} harus bilangan bulat ${min}-${max}`);
  return x;
};

function parseConfig(b, base = {}) {
  return {
    minutes_per_day: clampInt(b.minutesPerDay ?? base.minutes_per_day ?? 120, 'Menit online per hari', 1, 1440),
    days_required: clampInt(b.daysRequired ?? base.days_required ?? 5, 'Jumlah hari', 1, 7),
    income_target: clampInt(b.incomeTarget ?? base.income_target ?? 70000, 'Target pendapatan', 0, 1e9),
    reward: clampInt(b.reward ?? base.reward ?? 70000, 'Gaji pokok', 0, 1e9),
  };
}

/**
 * Perkiraan untung/rugi app per host per minggu jika host hanya memenuhi target lewat satu jalur.
 * Rugi = gaji (diamond x nilai Rp) - untung app dari koin yang dibelanjakan untuk mencapai target (skenario potongan Play 30%).
 */
async function risk(reward, target, minutesPerWeek = 0) {
  const m = await currentMargin(db);
  const salaryRp = reward * m.diamondRp;
  // Biaya Agora selama host live memenuhi syarat jam (host + rata-rata penonton, per menit)
  const infraRp = Math.round(Math.max(0, minutesPerWeek) * (1 + m.infra.avgViewers) * m.infra.agoraRpPerMin);
  const path = (share) => {
    if (!(share > 0) || target <= 0) return { coins: 0, marginRp: 0, lossRp: salaryRp + infraRp };
    const coins = target / share;
    const marginRp = coins * (m.worst.net - share * (1 + m.agencyRate) * m.diamondRp);
    return { coins, marginRp, lossRp: salaryRp + infraRp - marginRp };
  };
  const chat = path(m.chatShare);
  const gift = path(m.giftShare);
  return {
    salaryRp: Math.round(salaryRp),
    infraRp,
    chatOnly: { coins: Math.round(chat.coins), marginRp: Math.round(chat.marginRp), lossRp: Math.round(chat.lossRp) },
    giftOnly: { coins: Math.round(gift.coins), marginRp: Math.round(gift.marginRp), lossRp: Math.round(gift.lossRp) },
    risky: chat.lossRp > 0,
  };
}

async function adminList() {
  const { rows } = await db.query(`SELECT host_id FROM host_salary ORDER BY active DESC, created_at DESC`);
  const out = [];
  for (const r of rows) {
    const p = await progress(db, Number(r.host_id));
    const { rows: u } = await db.query(`SELECT display_name, username FROM users WHERE id = $1`, [r.host_id]);
    out.push({ hostId: Number(r.host_id), displayName: u[0].display_name, username: u[0].username, ...mapProgress(p) });
  }
  return out;
}

async function adminSave(adminId, hostIdRaw, body, { create }) {
  const hostId = clampInt(hostIdRaw, 'ID host', 1, 1e12);
  const { rows: u } = await db.query(`SELECT role, host_status FROM users WHERE id = $1`, [hostId]);
  if (!u.length || u[0].role !== 'host') throw notFound('Host tidak ditemukan');
  const { rows: ex } = await db.query(`SELECT * FROM host_salary WHERE host_id = $1`, [hostId]);
  if (create && ex.length && ex[0].active) throw badRequest('Host ini sudah ikut program gaji pokok', 'ALREADY_ENROLLED');
  if (!create && !ex.length) throw notFound('Host belum ikut program gaji pokok');
  let level = null;
  let cfg;
  if (body.level) {
    const { rows: lv } = await db.query(`SELECT * FROM salary_levels WHERE code = $1`, [String(body.level).toUpperCase()]);
    if (!lv.length) throw badRequest('Level tidak dikenal (A, S, atau SS)');
    level = lv[0].code;
    cfg = { minutes_per_day: lv[0].minutes_per_day, days_required: lv[0].days_required, income_target: lv[0].income_target, reward: lv[0].reward };
  } else {
    cfg = parseConfig(body, ex[0]);
  }
  const rk = await risk(cfg.reward, cfg.income_target, cfg.minutes_per_day * cfg.days_required);
  if (rk.risky && body.force !== true) {
    const e = badRequest(
      `Berisiko rugi: gaji ${cfg.reward.toLocaleString('id-ID')} diamond (±Rp ${rk.salaryRp.toLocaleString('id-ID')}) bisa melebihi untung app bila target dicapai hanya lewat chat ${rk.infraRp ? `(biaya Agora ±Rp ${rk.infraRp.toLocaleString('id-ID')} per host per minggu sudah dihitung) ` : ''}` +
        `(rugi ±Rp ${rk.chatOnly.lossRp.toLocaleString('id-ID')} per host per minggu). Jika lewat gift, app tetap untung ±Rp ${(-rk.giftOnly.lossRp).toLocaleString('id-ID')}.`,
      'LOSS_RISK'
    );
    throw e;
  }
  await db.query(
    `INSERT INTO host_salary (host_id, active, minutes_per_day, days_required, income_target, reward, created_by, level, level_week)
     VALUES ($1, true, $2, $3, $4, $5, $6, $7, ${WEEK_SQL})
     ON CONFLICT (host_id) DO UPDATE SET minutes_per_day = $2, days_required = $3, income_target = $4, reward = $5, updated_at = now(),
       level = CASE WHEN $7::text IS NOT NULL THEN $7 ELSE host_salary.level END,
       level_week = CASE WHEN $7::text IS NOT NULL OR NOT host_salary.active THEN ${WEEK_SQL} ELSE host_salary.level_week END,
       -- didaftarkan ulang setelah keluar: hitungan penghasilan mulai dari sekarang
       enrolled_at = CASE WHEN host_salary.active THEN host_salary.enrolled_at ELSE now() END,
       active = true`,
    [hostId, cfg.minutes_per_day, cfg.days_required, cfg.income_target, cfg.reward, adminId, level]
  );
  if (level) await db.query(`INSERT INTO salary_level_log (host_id, week_start, from_level, to_level, reason) VALUES ($1, ${WEEK_SQL}, $2, $3, 'admin')`, [hostId, ex[0] ? ex[0].level : null, level]);
  if (create) await notify(hostId, 'salary', 'Gaji pokok aktif', 'Kamu ikut program gaji pokok. Buka menu Gaji pokok di Saya untuk melihat targetnya.');
  return { ...(await status(db, hostId)), risk: rk };
}

async function adminRemove(hostIdRaw) {
  const { rowCount } = await db.query(`UPDATE host_salary SET active = false, updated_at = now() WHERE host_id = $1 AND active`, [clampInt(hostIdRaw, 'ID host', 1, 1e12)]);
  if (!rowCount) throw notFound('Host tidak ikut program');
}

// ---------------- Level A / S / SS ----------------
const mapLevel = (r) => ({ code: r.code, rank: r.rank, minutesPerDay: r.minutes_per_day, daysRequired: r.days_required, incomeTarget: r.income_target, reward: r.reward });

async function levels() {
  const { rows } = await db.query(`SELECT * FROM salary_levels ORDER BY rank`);
  return rows.map(mapLevel);
}

/** Ubah angka sebuah level; host aktif di level itu langsung memakai angka baru. */
async function adminSaveLevel(code, body) {
  const { rows: ex } = await db.query(`SELECT * FROM salary_levels WHERE code = $1`, [String(code).toUpperCase()]);
  if (!ex.length) throw notFound('Level tidak ditemukan');
  const cfg = parseConfig(body, ex[0]);
  const rk = await risk(cfg.reward, cfg.income_target, cfg.minutes_per_day * cfg.days_required);
  if (rk.risky && body.force !== true) {
    throw badRequest(
      `Berisiko rugi: gaji ${cfg.reward.toLocaleString('id-ID')} diamond (±Rp ${rk.salaryRp.toLocaleString('id-ID')}) bisa melebihi untung app bila target dicapai hanya lewat chat ${rk.infraRp ? `(biaya Agora ±Rp ${rk.infraRp.toLocaleString('id-ID')} per host per minggu sudah dihitung) ` : ''}` +
        `(rugi ±Rp ${rk.chatOnly.lossRp.toLocaleString('id-ID')} per host per minggu).`,
      'LOSS_RISK'
    );
  }
  await db.tx(async (client) => {
    await client.query(
      `UPDATE salary_levels SET minutes_per_day = $2, days_required = $3, income_target = $4, reward = $5, updated_at = now() WHERE code = $1`,
      [ex[0].code, cfg.minutes_per_day, cfg.days_required, cfg.income_target, cfg.reward]
    );
    await client.query(
      `UPDATE host_salary SET minutes_per_day = $2, days_required = $3, income_target = $4, reward = $5, updated_at = now() WHERE level = $1`,
      [ex[0].code, cfg.minutes_per_day, cfg.days_required, cfg.income_target, cfg.reward]
    );
  });
  return { ...(await levels()).find((l) => l.code === ex[0].code), risk: rk };
}

// Evaluasi level mulai Senin pukul 01.00 WIB (satu jam setelah pergantian minggu, supaya pendapatan Minggu malam sudah tercatat)
const ROLL_HOUR_WIB = 1;
/** true = sudah boleh evaluasi: bukan Senin 00.00-00.59 WIB. */
function rollTime(now = new Date()) {
  const wib = new Date(now.getTime() + 7 * 3600 * 1000);
  return !(wib.getUTCDay() === 1 && wib.getUTCHours() < ROLL_HOUR_WIB);
}

/**
 * Evaluasi level tiap Senin 01.00 WIB atas minggu lalu (Senin-Minggu): pendapatan chat + gift >= target level = naik satu level
 * (SS tetap SS), kurang dari target = turun satu level (A tetap A). Host yang baru didaftarkan minggu ini belum dievaluasi.
 * Idempoten lewat level_week. Mengembalikan jumlah host yang levelnya berubah.
 */
async function rollLevels({ now } = {}) {
  if (!rollTime(now)) return 0;
  const { rows: lv } = await db.query(`SELECT * FROM salary_levels ORDER BY rank`);
  if (!lv.length) return 0;
  const byRank = new Map(lv.map((l) => [l.rank, l]));
  const byCode = new Map(lv.map((l) => [l.code, l]));
  const { rows: due } = await db.query(
    `SELECT s.host_id, s.level, s.income_target, ${WEEK_SQL}::text AS cur_week,
            (${WEEK_SQL}::timestamp - interval '7 days') AT TIME ZONE 'Asia/Jakarta' AS prev_start,
            ${WEEK_SQL}::timestamp AT TIME ZONE 'Asia/Jakarta' AS cur_start
     FROM host_salary s
     WHERE s.active AND s.level IS NOT NULL AND (s.level_week IS NULL OR s.level_week < ${WEEK_SQL})
       AND s.enrolled_at < ${WEEK_SQL}::timestamp AT TIME ZONE 'Asia/Jakarta'`
  );
  let changed = 0;
  for (const r of due) {
    const res = await db.tx(async (client) => {
      const { rows: cur } = await client.query(`SELECT *, level_week::text AS lw FROM host_salary WHERE host_id = $1 AND active FOR UPDATE`, [r.host_id]);
      if (!cur.length || !cur[0].level || (cur[0].lw && cur[0].lw >= r.cur_week)) return null;
      const lvl = byCode.get(cur[0].level);
      if (!lvl) return null;
      const { rows: inc } = await client.query(
        `SELECT COALESCE(SUM(amount), 0)::bigint AS n FROM ledger
          WHERE user_id = $1 AND currency = 'diamond' AND amount > 0 AND reason IN ${INCOME_REASONS}
            AND created_at >= GREATEST($2::timestamptz, $4::timestamptz) AND created_at < $3::timestamptz`,
        [r.host_id, r.prev_start, r.cur_start, cur[0].enrolled_at]
      );
      const income = Number(inc[0].n);
      const target = cur[0].income_target;
      const up = income >= target;
      const next = byRank.get(lvl.rank + (up ? 1 : -1)) || lvl;
      await client.query(
        `UPDATE host_salary SET level = $2, minutes_per_day = $3, days_required = $4, income_target = $5, reward = $6, level_week = ${WEEK_SQL}, updated_at = now() WHERE host_id = $1`,
        [r.host_id, next.code, next.minutes_per_day, next.days_required, next.income_target, next.reward]
      );
      await client.query(
        `INSERT INTO salary_level_log (host_id, week_start, from_level, to_level, income, target, reason) VALUES ($1, ${WEEK_SQL}, $2, $3, $4, $5, $6)`,
        [r.host_id, lvl.code, next.code, income, target, next.code === lvl.code ? 'stay' : up ? 'up' : 'down']
      );
      return { from: lvl.code, to: next.code, up, income, target };
    });
    if (!res) continue;
    if (res.from !== res.to) {
      changed += 1;
      await notify(
        Number(r.host_id),
        'salary',
        res.up ? `Naik ke level ${res.to}!` : `Level turun ke ${res.to}`,
        res.up
          ? `Target minggu lalu tercapai (${res.income.toLocaleString('id-ID')} diamond). Minggu ini kamu di level ${res.to}.`
          : `Target minggu lalu belum tercapai (${res.income.toLocaleString('id-ID')} dari ${res.target.toLocaleString('id-ID')} diamond). Minggu ini kamu di level ${res.to}. Semangat, kamu bisa naik lagi!`
      );
    }
  }
  return changed;
}

module.exports = { levels, adminSaveLevel, rollLevels, rollTime, countedHostIds, tick, status, evaluate, sweep, risk, adminList, adminSave, adminRemove };
