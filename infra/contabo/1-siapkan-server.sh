#!/usr/bin/env bash
# Jalankan SEKALI di server BARU Contabo (Ubuntu 24.04), sebagai root:
#   bash 1-siapkan-server.sh
# Memasang Node 22, PM2, PostgreSQL, Docker, Caddy, dan firewall. Tidak menyentuh server lama.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Jalankan sebagai root"; exit 1; }
export DEBIAN_FRONTEND=noninteractive

apt-get update
apt-get install -y curl rsync git ufw python3 postgresql docker.io caddy
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt-get install -y nodejs
npm install -g pm2
systemctl enable --now docker postgresql caddy

# Pengguna ubuntu (sama seperti di EC2, supaya jalur ~/ngedate tetap sama)
if ! id ubuntu >/dev/null 2>&1; then
  adduser --disabled-password --gecos "" ubuntu
  usermod -aG sudo ubuntu
fi
echo 'ubuntu ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/90-ubuntu
mkdir -p /home/ubuntu/ngedate /home/ubuntu/.ssh
[ -f /root/.ssh/authorized_keys ] && cp /root/.ssh/authorized_keys /home/ubuntu/.ssh/ || true
chown -R ubuntu:ubuntu /home/ubuntu

# Firewall: port 7880 (API LiveKit) dan 3000 (backend) SENGAJA tidak dibuka, hanya lewat Caddy
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 7881/tcp
ufw allow 3478/udp
ufw allow 50000:60000/udp
ufw --force enable

echo
echo "Server siap. Node $(node -v), PostgreSQL $(psql --version | awk '{print $3}')."
echo "Langkah berikutnya: jalankan 2-kirim-data.sh di server LAMA."
