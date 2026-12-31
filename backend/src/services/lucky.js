const crypto = require('crypto');
const db = require('../db');
const { getSettings } = require('./settings');
const { ApiError } = require('../lib/errors');

/**
 * Lucky Box: pengguna membayar harga kotak (lucky_box_price) lalu satu gift diundi dari daftar gift aktif yang bobotnya > 0.
 * Gift terkirim ke host, dan host menerima bagian gift seperti biasa (gift_host_share x pengali gift) dari HARGA GIFT yang keluar.
 * Gift khusus VIP tidak ikut diundi (pengguna biasa tidak boleh mengirimnya).
 * Pengaman: persen rata-rata diamond host terhadap harga kotak dibatasi (lucky_max_percent).
 */

const DAY_START = `date_trunc('day', now() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta'`;

const hostDiamondsOf = (gift, share) => Math.min(Number(gift.price), Math.floor(Number(gift.price) * share * (Number(gift.host_multiplier) || 1)));

async function poolOf(client) {
  const { rows } = await client.query(`SELECT * FROM gifts WHERE active AND lucky_weight > 0 AND vip_min = 0 ORDER BY price, id`);
  return rows;
}

/** Hitungan peluang dan rata-rata untuk daftar gift yang ikut (rows) pada pengaturan tertentu. */
function statsOf(rows, settings) {
  const price = Number(settings.lucky_box_price);
  const share = Number(settings.gift_host_share);
  const total = rows.reduce((a, r) => a + Number(r.lucky_weight), 0);
  const gifts = rows.map((r) => {
    const chance = total > 0 ? Number(r.lucky_weight) / total : 0;
    return { id: Number(r.id), name: r.name, icon: r.icon, imageUrl: r.image_url, price: Number(r.price), chance, hostDiamonds: hostDiamondsOf(r, share) };
  });
  const expectedValue = gifts.reduce((a, g) => a + g.chance * g.price, 0);
  const expectedHost = gifts.reduce((a, g) => a + g.chance * g.hostDiamonds, 0);
  const hostPercent = price > 0 ? (expectedHost / price) * 100 : 0;
  const warn = Number(settings.lucky_warn_percent);
  const max = Number(settings.lucky_max_percent);
  return {
    price,
    dailyLimit: Number(settings.lucky_daily_limit),
    gifts,
    expectedValue: Math.round(expectedValue),
    expectedHost: Math.round(expectedHost * 10) / 10,
    hostPercent: Math.round(hostPercent * 10) / 10,
    warnPercent: warn,
    maxPercent: max,
    status: !gifts.length ? 'empty' : hostPercent > max ? 'blocked' : hostPercent > warn ? 'warn' : 'ok',
  };
}

async function stats(client = db) {
  const settings = await getSettings(client);
  return statsOf(await poolOf(client), settings);
}

async function openedToday(client, userId) {
  const { rows } = await client.query(`SELECT COUNT(*)::int AS n FROM lucky_spins WHERE user_id = $1 AND created_at >= ${DAY_START}`, [userId]);
  return rows[0].n;
}

/** Info untuk app pengguna: harga, sisa bukaan hari ini, dan daftar gift beserta peluangnya (persen). */
async function config(userId) {
  const st = await stats();
  const used = await openedToday(db, userId);
  const on = st.status !== 'empty' && st.status !== 'blocked' && st.price > 0;
  return {
    enabled: on,
    price: st.price,
    dailyLimit: st.dailyLimit,
    openedToday: used,
    remainingToday: st.dailyLimit > 0 ? Math.max(0, st.dailyLimit - used) : null,
    gifts: st.gifts.map((g) => ({ id: g.id, name: g.name, icon: g.icon, imageUrl: g.imageUrl, price: g.price, chancePercent: Math.round(g.chance * 100000) / 1000 })),
  };
}

/** Undi satu gift (pengacak aman). Mengembalikan { gift (baris gifts), price, hostDiamonds }. Menolak bila kotak tidak tersedia. */
async function pick() {
  const settings = await getSettings(db);
  const rows = await poolOf(db);
  const st = statsOf(rows, settings);
  if (!rows.length || st.status === 'blocked' || !(st.price > 0)) throw new ApiError(503, 'LUCKY_UNAVAILABLE', 'Lucky Box sedang tidak tersedia');
  const total = rows.reduce((a, r) => a + Number(r.lucky_weight), 0);
  const r = (crypto.randomInt(0, 1_000_000_000) / 1_000_000_000) * total;
  let acc = 0;
  let gift = rows[rows.length - 1];
  for (const row of rows) {
    acc += Number(row.lucky_weight);
    if (r < acc) {
      gift = row;
      break;
    }
  }
  return { gift, price: st.price, hostDiamonds: hostDiamondsOf(gift, Number(settings.gift_host_share)), dailyLimit: st.dailyLimit };
}

/** Dipanggil di dalam transaksi (baris user sudah terkunci): cek batas harian lalu catat bukaan. */
async function consume(client, userId, hostId, ctx, lucky) {
  // Kunci baris pengirim (dan host, urut id) lebih dulu: bukaan paralel dari beberapa chat/room tidak bisa melewati batas harian
  await require('./wallet').lockUsers(client, [userId, hostId]);
  if (lucky.dailyLimit > 0 && (await openedToday(client, userId)) >= lucky.dailyLimit) throw new ApiError(429, 'LUCKY_LIMIT', `Batas ${lucky.dailyLimit} bukaan Lucky Box hari ini sudah tercapai. Coba lagi besok.`);
  await client.query(
    `INSERT INTO lucky_spins (user_id, host_id, gift_id, paid_coins, prize_value, host_diamonds, context) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [userId, hostId, lucky.gift.id, lucky.price, Number(lucky.gift.price), lucky.hostDiamonds, ctx]
  );
}

module.exports = { stats, statsOf, poolOf, config, pick, consume, hostDiamondsOf };
