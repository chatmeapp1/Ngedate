# Live stream lewat LiveKit (server sendiri)

Pengganti Agora. Video & suara live lewat server LiveKit milik sendiri; chat, gift, game, PK skor tetap lewat backend (socket.io).

Backend memilih penyedia lewat `backend/.env`:

```
LIVE_PROVIDER=livekit
LIVEKIT_URL=wss://live.amoralive.net
LIVEKIT_API_KEY=<API key, dibuat di server LiveKit>
LIVEKIT_API_SECRET=<API secret, RAHASIA>
# opsional, bila API LiveKit dihubungi lewat alamat lain (default = LIVEKIT_URL diganti https)
# LIVEKIT_API_URL=https://live.amoralive.net
```

- **Jangan** menaruh API secret di chat, GitHub, atau kode app. Hanya di `.env` backend dan `livekit.yaml` di server LiveKit.
- Ganti kembali ke Agora cukup dengan `LIVE_PROVIDER=agora` lalu restart backend. Setting Agora tidak perlu dihapus.
- APK/PWA harus versi yang sudah mendukung LiveKit sebelum `LIVE_PROVIDER=livekit` dipakai di server produksi.

## Uji dengan akun tertentu (tanpa mengganti semua host)

Biarkan `LIVE_PROVIDER=agora`, lalu isi id host yang dipakai untuk uji:

```
LIVEKIT_URL=wss://live.amoralive.net
LIVEKIT_API_KEY=<API key>
LIVEKIT_API_SECRET=<API secret>
LIVEKIT_TEST_HOSTS=100001,100002
```

Host di daftar itu memakai LiveKit (harus memakai APK/PWA yang sudah mendukung LiveKit, begitu juga penontonnya).
Host lain tetap Agora. Kosongkan `LIVEKIT_TEST_HOSTS` untuk berhenti menguji.

## Cara kerja

1. Host menekan **Mulai Live** → backend memberi `livekit: { url, room, identity, token }`. Token dibuat di server (berlaku 12 jam), boleh mengirim video/suara.
2. App host masuk room LiveKit dan mengirim **detak** ke `POST /api/live/:id/heartbeat` (sama seperti Agora): live / terputus / berakhir ditentukan dari detak.
3. Penonton: `GET /api/live/:id` memberi token penonton (hanya menonton, tidak bisa menyiarkan).
4. PK: detail siaran memberi `pk.right.livekit` untuk menonton room host lawan.
5. Siaran berakhir (host, admin, terputus, batas waktu): backend menutup room lewat API LiveKit (`DeleteRoom`) sehingga host & penonton keluar.

## Server

Jalankan LiveKit di **EC2 terpisah** dari backend (video memakai bandwidth & CPU besar).

- Ukuran awal: 4 vCPU / 8 GB (mis. c6i.xlarge / c7i.xlarge), **Elastic IP**.
- DNS: `live.amoralive.net` → Elastic IP server LiveKit.
- Security Group (masuk):
  - TCP 80, 443 (Caddy: sertifikat & wss)
  - TCP 7881 (RTC lewat TCP)
  - UDP 3478 (TURN)
  - UDP 50000-60000 (RTC)

### Pasang (Ubuntu)

```bash
# 1. Docker
sudo apt-get update && sudo apt-get install -y docker.io caddy
sudo systemctl enable --now docker

# 2. Buat kunci API (catat hasilnya, JANGAN dikirim ke chat)
sudo docker run --rm livekit/livekit-server generate-keys

# 3. Konfigurasi
sudo mkdir -p /opt/livekit
sudo curl -fsSL -o /opt/livekit/livekit.yaml https://raw.githubusercontent.com/chatmeapp1/Ngedate/claude/livekit/infra/livekit/livekit.yaml.example
sudo nano /opt/livekit/livekit.yaml     # ganti ISI_API_KEY: ISI_API_SECRET dengan kunci dari langkah 2

# 4. Jalankan (network host supaya port UDP langsung)
sudo docker run -d --name livekit --restart unless-stopped --network host \
  -v /opt/livekit/livekit.yaml:/livekit.yaml livekit/livekit-server --config /livekit.yaml

# 5. Caddy untuk https/wss
echo 'live.amoralive.net {
  reverse_proxy 127.0.0.1:7880
}' | sudo tee /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

Cek: `curl https://live.amoralive.net` harus menjawab `OK`.

Lalu di server backend isi `.env` seperti di atas dan restart backend.

## Biaya

Biaya terbesar = bandwidth keluar (± 6 MB per penonton per menit untuk 480p). Pantau di AWS Billing; bila besar, pindahkan server LiveKit ke penyedia dengan kuota bandwidth besar.
