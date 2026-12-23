# Amora Live Host Studio (PWA)

PWA terpisah untuk Host Amora Live, dibuat di folder `anchor-pwa/` agar tidak mengubah aplikasi Expo Android maupun backend.

## Development

```bash
cd anchor-pwa
npm install
npm run dev
```

Default API: `https://api.amoralive.net`. Untuk staging, set `VITE_API_BASE`.

## Build

```bash
npm run build
npm run preview
```

Hasil build ada di `dist/`. Sajikan folder tersebut melalui HTTPS di `anchor.amoralive.net`.

## Catatan penting

- Login menggunakan endpoint autentikasi Amora yang sudah ada. Backend menerapkan satu sesi aktif per akun; login di PWA akan menggantikan sesi perangkat sebelumnya.
- Penerbitan video menggunakan Agora Web SDK. Backend harus dikonfigurasi dengan provider Agora dan App Certificate agar endpoint live mengembalikan token.
- Kamera/mikrofon hanya dapat digunakan di secure context (HTTPS atau localhost). Uji akhir wajib dilakukan di Safari iPhone sungguhan.
- Versi awal ini mencakup login Host dan alur siaran dasar (kamera, mikrofon, ganti kamera, akhiri Live). Fitur beauty native Tencent Android, PK, gift, dan fitur host lain belum masuk tahap ini.
