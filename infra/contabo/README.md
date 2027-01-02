# Pindah server dari AWS EC2 ke Contabo

Backend, database, foto, LiveKit, dan Caddy saat ini ada di **satu EC2** (`api.amoralive.net` dan `live.amoralive.net` → IP yang sama).
Semuanya dipindah ke satu VPS Contabo. **App di HP tidak perlu diperbarui**: app memakai nama domain, jadi cukup DNS yang diganti.

> Rahasia (`.env`, `livekit.yaml`, file kunci) disalin **langsung dari server ke server** oleh skrip. Jangan ditempel di chat.

## 0. Persiapan

1. Sewa **Contabo Cloud VPS** (mis. VPS 20: 6 vCPU / 12 GB), lokasi **Singapore**, sistem **Ubuntu 24.04**.
2. Catat **IP** Contabo dan **password root** dari email Contabo.
3. Di pengelola DNS (tempat domain amoralive.net diatur), turunkan **TTL** `api` dan `live` menjadi **300 detik** satu hari sebelumnya, supaya pindahnya cepat.

## 1. Siapkan server Contabo (sekali, server lama tetap jalan)

Semua perintah dijalankan dari **terminal EC2** (tidak perlu aplikasi SSH lain). Ganti `IP_CONTABO` dengan IP dari email Contabo:

```bash
cd ~/ngedate && git pull
scp ~/ngedate/infra/contabo/1-siapkan-server.sh root@IP_CONTABO:
ssh root@IP_CONTABO bash 1-siapkan-server.sh
```

Ketik `yes` bila ditanya fingerprint, lalu password root Contabo (password tidak terlihat saat diketik). Tunggu ± 5 menit sampai tampil `Server siap`.

## 2. Uji coba (server lama tetap jalan)

Di **server lama (EC2)**:

```bash
cd ~/ngedate && git pull
bash ~/ngedate/infra/contabo/2-kirim-data.sh IP_CONTABO
```

Password root Contabo diminta **sekali**. Lalu di **Contabo**:

```bash
bash /home/ubuntu/ngedate/infra/contabo/3-pulihkan.sh
```

Di akhir harus tampil `Cek backend : {"ok":true}` dan `Cek LiveKit : OK`, plus jumlah pengguna sama seperti di server lama.

## 3. Pindah sungguhan (jam sepi, ± 15–30 menit)

1. Di **EC2**: hentikan backend supaya tidak ada data baru yang tertinggal
   ```bash
   pm2 stop amora
   bash ~/ngedate/infra/contabo/2-kirim-data.sh IP_CONTABO
   ```
2. Di **Contabo**: `bash /home/ubuntu/ngedate/infra/contabo/3-pulihkan.sh`
3. Di pengelola DNS: ubah **A record** `api.amoralive.net` dan `live.amoralive.net` ke **IP Contabo**.
4. Tunggu 5–10 menit. Caddy di Contabo otomatis membuat sertifikat HTTPS setelah DNS pindah. Cek dari HP:
   - buka `https://api.amoralive.net/health` → `{"ok":true}`
   - buka `https://live.amoralive.net` → `OK`
5. **Jangan jalankan lagi** `amora` di EC2 (data bisa terpecah ke dua server).

## 4. Cek setelah pindah

- [ ] Login (akun lama, login cepat, Google)
- [ ] Foto profil, gift, banner tampil
- [ ] Chat & kirim gift, koin/diamond berkurang/bertambah benar
- [ ] Mulai live, penonton bisa melihat & mendengar, kursi tamu
- [ ] Top up (seller / pembayaran), notifikasi push
- [ ] Panel admin `https://api.amoralive.net/admin` dan panel agency
- [ ] Bila ada layanan yang membatasi **IP server** (mis. whitelist IP di payment gateway), daftarkan IP Contabo

## 5. Setelah aman (1–2 minggu)

- Matikan (stop) EC2, lalu hapus setelah yakin. Elastic IP yang tidak terpakai juga ditagih: **Release** di AWS.
- Bucket S3 `amora-media-staging` boleh disimpan sebagai cadangan lalu dihapus. Di Contabo file disimpan di disk (`MEDIA_S3_BUCKET` dinonaktifkan otomatis).
- **Backup harian** jalan otomatis jam 03:30 ke `/home/ubuntu/backup` (14 hari). Sesekali salin ke tempat lain (PC / Google Drive), karena paket Contabo murah tidak punya snapshot otomatis.

## Balik ke AWS bila ada masalah

Selama EC2 belum dihapus: ubah DNS kembali ke `54.251.245.115`, lalu di EC2 `pm2 start amora`.
Data yang masuk di Contabo sejak pindah tidak ikut kembali, jadi putuskan secepatnya (di jam-jam pertama).
