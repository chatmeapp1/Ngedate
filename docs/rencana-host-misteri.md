# Rencana fitur: Host Misteri (dikerjakan setelah launch)

Keputusan pemilik (ikut saran):
1. Selama misteri, nama & foto host disembunyikan ("Host Misteri ❓"), di room dan di kartu beranda.
2. Target koin diisi host sendiri, dibatasi min/max dari panel admin.
3. Setelah terbuka 100%, live berlanjut normal; misteri baru hanya di live berikutnya.

## Alur
- Host: menu "Mode Misteri" di persiapan / saat live -> isi target koin room -> Mulai. Host melihat kameranya jelas.
- Penonton: video host dipixel (faktor bertahap), suara tetap jelas. Bar "Buka Misteri x / target".
- Semua gift semua penonton sejak misteri dimulai (live_gift_log, termasuk Lucky Box = harga kotak) menambah bar.
- 5 tahap: 20/40/60/80/100%. Faktor pixel kira-kira 40 -> 24 -> 14 -> 8 -> 4 -> terbuka (1).
  Tiap tahap: animasi + baris obrolan "Misteri terbuka 40%!". 100%: perayaan + "👑 Pembuka Misteri: <penyumbang terbesar>".
- Beranda: kartu live misteri = sampul buram + label "🎭 Misteri".

## Teknis (ringkas)
- Backend: kolom live_streams.mystery_target, mystery_started_at, mystery_revealed_at; PUT /api/live/:id/mystery;
  hitung progres setelah sendGift; siarkan live:mystery { progress, stage, revealed }.
  detail/listLive/hostBrief: sembunyikan nama, avatar, id profil selama misteri belum terbuka.
- Pengaturan admin: mystery_target_min / mystery_target_max.
- App: LiveKitRemoteView/AgoraRemoteView menerima faktor pixel (pola blur room tiket);
  bar progres + animasi tahap; menu host; kartu beranda.
- Catatan: pixel diproses di HP penonton (cukup untuk fitur hiburan).
- Perkiraan: ±1 hari, OTA saja (tanpa APK baru).
