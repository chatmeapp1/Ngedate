# Live stream lewat Agora

Pilihan penyedia live. Server memilih lewat `backend/.env`:

```
LIVE_PROVIDER=agora
AGORA_APP_ID=<App ID dari console Agora>
AGORA_APP_CERTIFICATE=<App Certificate, RAHASIA>
```

- `LIVE_PROVIDER` tidak diisi atau `mediamtx` = jalur RTMP + LL-HLS (lihat `infra/mediamtx`).
- **Jangan** menaruh App Certificate di chat, GitHub, atau kode app. Hanya di `.env` server.
- App Certificate kosong = proyek Agora mode "App ID only" (tanpa token). Boleh untuk uji coba singkat, jangan untuk produksi.
- Setelah mengubah `.env`, restart backend (`npm start`).

## Cara kerja

1. Host menekan **Mulai Live**. Backend membuat siaran dan memberi app host: App ID, nama channel, uid, dan token penyiar (dibuat di server, berlaku 12 jam).
2. App host masuk channel Agora sebagai penyiar (480x848, 24 fps) dan mengirim **detak** ke `POST /api/live/:id/heartbeat` tiap 8 detik.
3. Backend menandai siaran **live** begitu ada detak, **terputus** bila detak berhenti 15 detik, dan **berakhir** setelah 30 detik terputus.
4. Penonton membuka siaran: backend memberi token penonton (subscriber) lewat `GET /api/live/:id`. App penonton masuk channel sebagai audience (latensi rendah) dan menampilkan video host.
5. Admin menghentikan siaran dari panel admin → Live stream: siaran ditandai berakhir dan app host serta penonton keluar dari channel. (Pemutusan paksa lewat REST API Agora belum dipasang; token tetap berlaku sampai app keluar.)

## Biaya

Agora menagih per menit per peserta (host dan tiap penonton). Video 480x848 masuk kelas SD (≤ 409.600 piksel) yang lebih murah daripada HD. Cek harga terbaru di halaman Agora sebelum produksi.
