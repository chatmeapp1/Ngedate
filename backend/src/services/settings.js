const db = require('../db');

const DEFAULTS = {
  // Pembagian hasil: host 30% BERSIH; komisi agency (default 10%, per agency) dibayar dari bagian app
  // -> host 30%, agency 10%, platform 60%.
  host_share: 0.3, // pesan chat berbayar
  // Gift: host menerima 10% dari harga gift; gift bertanda x2 menjadi 20% (pengali diatur per gift di panel admin)
  gift_host_share: 0.1,
  // Sub-agency: agency pengundang (induk) menerima persen ini DARI komisi sub-agency yang ia undang (dipotong dari bagian sub-agency)
  sub_agency_rate: 0.02,
  chat_price_min: 0,
  chat_price_max: 10000,
  wa_threshold_min: 10000,
  wa_threshold_max: 100000000,
  // Host Misteri: batas target koin room yang boleh diisi host
  mystery_target_min: 10000,
  mystery_target_max: 10000000,
  reply_window_hours: 24,
  // Penarikan diamond host. 6.667 diamond = 1 USD, yaitu 1 diamond = Rp 2,55 pada Rp 17.000/USD
  // (aman dari rugi: lihat services/economy.js)
  withdraw_diamonds_per_usd: 6667,
  withdraw_usd_idr: 17000, // kurs pembayaran untuk host Indonesia
  withdraw_min_diamonds: 70000, // minimal diamond per penarikan (= sekitar US$ 10,50)
  withdraw_fee_percent: 0, // biaya penarikan (% dari jumlah)
  withdraw_usdt_fee_usd: 1, // biaya jaringan USDT (TRC20) per penarikan, dalam USD
  // Biaya infrastruktur (perkiraan) untuk pengaman gaji pokok & kartu margin: Agora per orang per menit (video HD sekitar US$3,99 per 1.000 menit), rata-rata penonton per host saat live, server per bulan
  infra_agora_rp_per_min: 68,
  infra_avg_viewers: 3,
  infra_server_rp_month: 1500000,
  // Harga jual 1 koin (Rupiah), dipakai menghitung harga otomatis paket koin. Terpisah dari nilai diamond host.
  coin_price_idr: 2,
  // Level (0-10) dan VIP (1-5) dari TOTAL top up koin. Level 0 dimulai dari 0.
  level_thresholds: [0, 2000, 30000, 80000, 150000, 250000, 500000, 1000000, 2000000, 5000000, 10000000],
  vip_thresholds: [300000, 700000, 1400000, 2800000, 4000000],
  // Level host (0-10) dari total PENGHASILAN diamond 7 hari terakhir (bergulir)
  host_level_thresholds: [0, 300, 3000, 5000, 10000, 70000, 150000, 300000, 500000, 1000000, 5000000],
  // Foto/video privat dari host: harga buka maksimum (koin), batas kiriman per host per hari, panjang video maksimum (detik)
  host_media_price_max: 100000,
  host_media_per_day: 30,
  host_video_max_seconds: 300,
  // Kartu pesan gratis (VIP): jumlah per hari, dan diamond untuk host per pesan gratis (dibayar app)
  free_cards_per_day: 5,
  free_card_host_diamonds: 5,
  // Check-in harian (hari 1-7). Semua hadiah dibiayai app, jadi dibuat kecil.
  // Format tiap hari: coins:JUMLAH | cards:JUMLAH (pesan gratis) | frame:MODEL:HARI (bingkai avatar sementara, MODEL 1 atau 2)
  checkin_rewards: ['coins:10', 'frame:1:3', 'cards:5', 'coins:10', 'cards:5', 'frame:2:3', 'coins:100'],
  // Tugas host: hadiah DIAMOND (dibayar app, bisa ditarik host, jadi buat kecil) dan target sukai per hari
  task_reward_moment: 100,
  task_reward_photos: 600,
  task_reward_checkin: 10,
  task_reward_like: 20,
  task_like_target: 50,
  // Host dengan penghasilan 7 hari terbesar: tampil di urutan atas dengan kartu berkilau (0 = nonaktif)
  top_host_count: 3,
  // Lucky Box: harga kotak (koin), batas bukaan per pengguna per hari, dan batas persen diamond host terhadap harga kotak
  lucky_box_price: 1000,
  lucky_daily_limit: 0,
  lucky_warn_percent: 25,
  lucky_max_percent: 35,
  // Pengumuman global di semua ruang live: gift bernilai >= announce_gift_min koin, atau menang Lucky >= announce_lucky_min koin (0 = nonaktif)
  announce_gift_min: 50000,
  announce_lucky_min: 5000,
  // Kemenangan Lucky Gift yang tampil sebagai baris di obrolan live: minimal koin (0 = semua kemenangan)
  lucky_chat_min: 5000,
  // Menu Beauty (GPUPixel) untuk host: 0 = sembunyi, 1 = tampil sebagai menu terpisah dari Kecantikan Agora (HP/APK tanpa dukungan tetap memakai Agora)
  beauty_gpupixel: 0,
  live_bots: process.env.NODE_ENV === 'test' ? 0 : 10, // 10 bot per room; tes lain mengandalkan hitungan penonton asli
  // Kemenangan Lucky kecil (>= lucky_ticker_min dan < lucky_chat_min) tampil sebagai pil sementara di layar, bukan baris obrolan (0 = semua kemenangan)
  lucky_ticker_min: 200,
  // Hadiah peringkat mingguan (Senin-Minggu WIB), dibagikan otomatis setelah minggu berakhir. Hadiah = daftar token dipisah koma:
  // pengirim gift: coins:N | cards:N | frame:MODEL:HARI; host: diamonds:N. weekly_rank_min_* = skor minimal untuk berhak (0 = siapa saja). weekly_rank_enabled 0 = nonaktif.
  weekly_rank_enabled: 1,
  weekly_rank_senders_1: 'frame:1:7, cards:5',
  weekly_rank_senders_2: 'cards:3',
  weekly_rank_senders_3: 'cards:1',
  weekly_rank_hosts_1: 'diamonds:1000',
  weekly_rank_hosts_2: 'diamonds:500',
  weekly_rank_hosts_3: 'diamonds:200',
  weekly_rank_min_senders: 10000,
  weekly_rank_min_hosts: 10000,
  // Kode undangan: koin sambutan untuk teman yang memakai kode, koin untuk pengundang setelah teman top up pertama (>= referral_min_topup koin),
  // maksimal referral_max_rewards hadiah per pengundang; kode hanya bisa dipakai dalam referral_redeem_days hari setelah mendaftar (0 = nonaktif per hadiah)
  referral_reward_referee: 500,
  referral_reward_referrer: 1000,
  referral_min_topup: 10000,
  referral_max_rewards: 50,
  referral_redeem_days: 7,
  // Bonus top up pertama: persen koin tambahan dari top up pertama pengguna (0 = nonaktif), dibatasi first_topup_bonus_max koin. Tidak menambah total top up (level/VIP).
  first_topup_bonus_percent: 20,
  first_topup_bonus_max: 20000,
  // Room tiket: harga gift yang boleh dijadikan tiket (koin)
  ticket_min_price: 100,
  ticket_max_price: 100000,
  // Pengumuman host (pil di kanan atas layar live) hilang otomatis setelah sekian menit (0 = tetap sampai dihapus host)
  live_note_minutes: 15,
  // Notifikasi ke pengikut saat host mulai live: maksimal penerima per siaran (0 = nonaktif) dan jeda antar notifikasi per host (menit)
  live_notify_max: 1000,
  live_notify_cooldown_min: 30,
  // Lucky Gift (jackpot): host menerima jackpot_host_share dari harga gift; pengirim bisa menang koin (harga x pengali) dari tabel peluang.
  // jackpot_table = [[pengali, peluang %], ...]; jackpot_max_win = batas koin kemenangan per undian; jackpot_pity = jaminan menang kecil setelah N undian kosong (0 = nonaktif);
  // jackpot_rtp_max (%) dan jackpot_worst_max (%) = pengaman: tabel/bagian host yang melewatinya ditolak; jackpot_daily_spend_limit = batas belanja Lucky Gift per pengguna per hari (0 = tanpa batas)
  jackpot_host_share: 0.01,
  jackpot_table: [[2, 12], [3, 4], [5, 2], [10, 0.8], [50, 0.2], [100, 0.04], [500, 0.0048]],
  jackpot_max_win: 50000,
  jackpot_pity: 30,
  jackpot_rtp_max: 75,
  jackpot_worst_max: 35,
  jackpot_daily_spend_limit: 0,
  // Hari wangi / hari bau Lucky Gift (hari sama dengan game slot, game_luck_days per minggu): peluang menang dikali jackpot_luck_good (%) di hari wangi
  // dan jackpot_luck_bad (%) di hari bau. Rata-rata seminggu ikut dicek oleh jackpot_rtp_max.
  jackpot_luck_enabled: process.env.NODE_ENV === 'test' ? 0 : 1, // tes lain mengandalkan peluang tabel apa adanya
  jackpot_luck_good: 140,
  jackpot_luck_bad: 70,
  // Jatah kemenangan besar Lucky Gift: tiap hari jackpot_big_daily kali pengali jackpot_big_mult, dibagikan di jam acak ke kiriman x1 pertama
  // setelah jam itu (gift harga >= jackpot_big_min_price). Satu pengguna maks jackpot_big_per_user kali per hari (0 = tanpa batas).
  jackpot_big_enabled: process.env.NODE_ENV === 'test' ? 0 : 1,
  jackpot_big_mult: 500,
  jackpot_big_daily: 3,
  jackpot_big_per_user: 1,
  jackpot_big_min_price: 0,
  // Gift mahal lebih susah mendapat jatah menang besar: peluang mengambil jatah = harga acuan / harga gift (maks 100%).
  // Acuan 100: gift <= 100 selalu, gift 1.000 = 10%, gift 5.000 = 2%. 0 = semua harga sama. jackpot_big_max_win = batas koin jatah besar (0 = tanpa batas).
  jackpot_big_price_ref: 100,
  jackpot_big_max_win: 0,
  // Kolam hadiah Lucky Gift: aktif = kemenangan dibayar dari kolam yang diisi jackpot_pool_percent (%) dari tiap kiriman.
  // Saat saldo kolam >= jackpot_pool_hot (koin, 0 = nonaktif) peluang menang dikali jackpot_pool_boost (%).
  jackpot_pool_enabled: 0,
  jackpot_pool_percent: 85,
  jackpot_pool_hot: 0,
  jackpot_pool_boost: 150,
  // Kolam per room (butuh kolam hadiah aktif): tiap siaran punya saldo sendiri. jackpot_room_global_share (%) dari isi kolam masuk ke kolam global,
  // sisanya ke room. Room baru mendapat modal awal jackpot_room_seed koin dari kolam global (sekali per host per hari, total per hari maks jackpot_room_seed_daily)
  // dan selama jackpot_room_new_minutes menit pertama peluang dikali jackpot_room_new_boost (%). jackpot_room_hot = saldo room untuk peluang naik (jackpot_pool_boost).
  jackpot_room_enabled: 0,
  jackpot_room_global_share: 20,
  jackpot_room_seed: 5000,
  jackpot_room_seed_daily: 200000,
  jackpot_room_new_minutes: 10,
  jackpot_room_new_boost: 200,
  jackpot_room_hot: 0,
  // Game Taman (roda 8 slot): aktif, level minimal, lama taruhan per ronde (detik), batas taruhan per pengguna per ronde (koin),
  // dan batas total pembayaran maksimal per slot per ronde (koin; taruhan ditolak bila melebihi, supaya app tidak rugi besar)
  game_min_level: 2, // semua game: level minimal penonton (ikon game muncul)
  park_enabled: 1,
  park_bet_seconds: 25,
  park_max_bet_round: 5000000,
  park_max_exposure: 10000000,
  park_max_slots: 6, // jumlah gambar berbeda yang boleh dipasang satu pengguna per ronde (dari 8)
  // Kemenangan Taman >= nilai ini (koin) diumumkan: baris obrolan di room tempat bermain + pil hijau di semua room live (0 = nonaktif)
  park_win_notify_min: 5000,
  patti_enabled: 1,
  patti_bet_seconds: 25,
  patti_max_bet_round: 5000000,
  patti_max_exposure: 10000000,
  patti_win_notify_min: 5000,
  luck_enabled: 1,
  luck_bet_seconds: 25,
  luck_max_bet_round: 5000000,
  luck_max_exposure: 10000000,
  luck_win_notify_min: 5000,
  // Game Lucky Gem (slot): aktif, level minimal, kemenangan maksimal per putaran (koin; sisanya dipotong), kemenangan yang diumumkan di room (koin, 0 = nonaktif)
  gem_enabled: 1,
  gem_max_win: 5000000,
  gem_win_notify_min: 50000,
  slots_enabled: 1,
  slots_max_win: 5000000,
  slots_win_notify_min: 50000,
  candy_enabled: 1,
  candy_max_win: 5000000,
  candy_win_notify_min: 50000,
  // Hari wangi / hari bau (Lucky Gem, Slot 77, Sweet Candy): tiap pemain dapat game_luck_days hari wangi acak per minggu.
  // Hari wangi: putaran zonk diundi ulang (maks good_rolls kali) selama kemenangan hari itu < good_rtp x taruhan dan untung bersih < good_max_profit.
  // Hari bau: putaran menang diundi ulang dengan peluang bad_chance selama kemenangan hari itu > bad_rtp x taruhan.
  game_luck_enabled: process.env.NODE_ENV === 'test' ? 0 : 1, // tes lain mengandalkan hasil mesin apa adanya
  game_luck_days: 3,
  game_luck_good_rtp: 1.2,
  game_luck_good_rolls: 2,
  game_luck_good_max_profit: 300000,
  game_luck_bad_rtp: 0.5,
  game_luck_bad_chance: 0.6,
  // Gaji pokok host: 1 = waktu dihitung saat host SIARAN LIVE, 0 = saat host online di app
  salary_require_live: 1,
  // Batas durasi SEKALI siaran live (menit). 0 = tanpa batas. Siaran diputus otomatis saat batas tercapai; host boleh langsung mulai lagi.
  live_max_minutes: 120,
  // LiveKit otomatis: 1 = semua host dengan APK yang mendukung LiveKit siaran lewat LiveKit (APK lama tetap Agora); 0 = hanya host uji LIVEKIT_TEST_HOSTS
  livekit_auto: 1,
  // Bukti siaran: app host menanyakan "Kamu masih di sana?" bila sunyi & tanpa aktivitas selama N menit (0 = mati); foto bukti disimpan N hari
  presence_check_minutes: 5,
  snapshot_keep_days: 7,
  // Battle PK antar host
  // Label di kartu host: HOT = N host dengan pengunjung profil terbanyak 24 jam terakhir (min. pengunjung), NEW = bergabung dalam N hari
  host_hot_count: 6,
  host_hot_min_views: 3,
  host_new_days: 7,
  pk_enabled: 1,
  pk_minutes: 5,            // durasi sekali PK
  pk_invite_seconds: 30,    // waktu menjawab undangan
  pk_user_daily_limit: 0,   // batas koin per pengguna per hari untuk gift yang dikirim saat PK (0 = tanpa batas)
  pk_reward_hours: 24,      // lama bingkai avatar "Juara PK" untuk pemenang (jam, 0 = tanpa hadiah)
  pk_assets: {},            // gambar tampilan PK yang diunggah admin (slot -> url); kosong = bawaan app
  utask_reward_avatar: 30,
  utask_reward_match: 20,
  utask_reward_follow: 20,
  utask_reward_topup: 1000,
  utask_reward_vip: 2000,
  utask_reward_beginner_all: 100,
  utask_reward_checkin: 5,
  utask_reward_match_day: 10,
  utask_reward_chat: 20,
  utask_reward_gift: 10,
  utask_reward_momlike: 5,
  utask_reward_daily_all: 1000,
  // Foto & video di chat untuk VIP: batas kiriman per hari (cegah penyalahgunaan penyimpanan)
  vip_media_per_day: 30,
  // Efek masuk room per tingkat VIP (video MP4 transparan): 5 isian untuk VIP 1-5, tiap isian null atau { url, blend }
  vip_entry_fx: [null, null, null, null, null],
  // Top up koin: pemesanan lewat WhatsApp admin (sampai Google Play Billing dipasang)
  topup_gateway: 0, // pembayaran otomatis di app: 0 = mati (pesan lewat WhatsApp), 1 = Midtrans, 2 = DOKU
  topup_contact: '', // nomor WhatsApp admin, hanya angka dengan kode negara (mis. 6281234567890)
  // Tautan unduh app (Play Store atau APK) untuk tombol "Unduh Amora" di halaman share dan halaman depan; kosong = ke bagian unduh halaman depan
  app_download_url: '',
  topup_note: 'Pilih paket, lalu pesan lewat WhatsApp admin. Koin ditambahkan setelah pembayaran dikonfirmasi.',
};

async function getSettings(client = db) {
  const { rows } = await client.query(`SELECT key, value FROM settings`);
  const out = { ...DEFAULTS };
  for (const r of rows) out[r.key] = r.value;
  return out;
}

async function updateSettings(patch) {
  const allowed = Object.keys(DEFAULTS);
  for (const [key, value] of Object.entries(patch)) {
    if (!allowed.includes(key)) continue;
    await db.query(
      `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [key, JSON.stringify(value)]
    );
  }
  return getSettings();
}

module.exports = { getSettings, updateSettings, DEFAULTS };
