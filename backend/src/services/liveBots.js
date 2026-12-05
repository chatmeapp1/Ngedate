/**
 * Penonton bot: pengisi daftar penonton room live supaya room terlihat ramai.
 * Bot BUKAN akun di database: hanya ditampilkan (jumlah penonton, daftar penonton, profil mini). Bot tidak bisa chat,
 * kirim gift, dan tidak memengaruhi pendapatan, peringkat, statistik, atau ringkasan siaran. Room terkunci (tiket) tanpa bot.
 */
const BASE = 900000000; // id bot, jauh di atas id pengguna asli

const NAMES = [
  'Rina', 'Dimas', 'Sari', 'Budi', 'Putri', 'Andi', 'Wulan', 'Reza', 'Dewi', 'Fajar', 'Nina', 'Bayu', 'Intan', 'Rizky', 'Maya',
  'Agus', 'Lestari', 'Hendra', 'Citra', 'Yoga', 'Ayu', 'Eko', 'Fitri', 'Galih', 'Mega', 'Tegar', 'Salsa', 'Arif', 'Nadia', 'Dika',
  'Rani', 'Ilham', 'Tika', 'Wahyu', 'Anisa', 'Doni', 'Vina', 'Bagas', 'Lia', 'Raka', 'Sinta', 'Joko', 'Mira', 'Yusuf', 'Dena',
  'Kevin', 'Alya', 'Naufal', 'Cantika', 'Rafi', 'Bunga', 'Gilang', 'Zahra', 'Teguh', 'Olivia', 'Ferry', 'Amel', 'Bima', 'Yuni', 'Aldo',
];
const FEMALE = new Set(['Rina', 'Sari', 'Putri', 'Wulan', 'Dewi', 'Nina', 'Intan', 'Maya', 'Lestari', 'Citra', 'Ayu', 'Fitri', 'Mega', 'Salsa', 'Nadia', 'Rani', 'Tika', 'Anisa', 'Vina', 'Lia', 'Sinta', 'Mira', 'Dena', 'Alya', 'Cantika', 'Bunga', 'Zahra', 'Olivia', 'Amel', 'Yuni']);
const SUFFIX = ['', '', '_', '99', '21', '88', '.id', '_ID', '07', '24'];

function hash(n) {
  let x = (n ^ 0x9e3779b9) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

function make(streamId, i) {
  const h = hash(streamId * 131 + i * 7919);
  const name = NAMES[h % NAMES.length];
  const female = FEMALE.has(name);
  return {
    id: BASE + Number(streamId) * 100 + i,
    displayName: name + SUFFIX[(h >>> 8) % SUFFIX.length],
    avatarUrl: female ? '/bots/bot-f.webp' : '/bots/bot-m.webp',
    level: 1 + ((h >>> 12) % 6),
    vip: 0,
    age: 19 + ((h >>> 16) % 17),
    countryCode: 'ID',
  };
}

/** Bot untuk satu room (urutan tetap, sama setiap dipanggil). */
function botsFor(streamId, n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(make(streamId, i));
  return out;
}

/** Jumlah bot untuk sebuah siaran: 0 bila room terkunci (tiket) atau fitur dimatikan. */
function countFor(stream, settings) {
  if (!stream || stream.ticket_gift_id || stream.ticket_price) return 0;
  const n = Math.floor(Number(settings && settings.live_bots));
  return Number.isFinite(n) ? Math.max(0, Math.min(50, n)) : 0;
}

/** Bot milik siaran ini bila id cocok, selain itu null. */
function findBot(streamId, botId, n) {
  const idx = Number(botId) - BASE - Number(streamId) * 100;
  if (!Number.isInteger(idx) || idx < 0 || idx >= n) return null;
  return make(streamId, idx);
}

module.exports = { botsFor, countFor, findBot };
