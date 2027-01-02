#!/usr/bin/env bash
# Jalankan di server LAMA (EC2), sebagai ubuntu:
#   bash ~/ngedate/infra/contabo/2-kirim-data.sh IP_CONTABO
# Menyalin kode, .env, foto (uploads, private-media, apk-files), database, LiveKit, dan Caddy ke server baru.
# Tidak menghapus apa pun di server lama. Boleh dijalankan berkali-kali (yang terakhir = data terbaru).
set -euo pipefail
NEW="${1:?Pakai: bash 2-kirim-data.sh IP_CONTABO}"
DEST="root@$NEW"
APP="$HOME/ngedate"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# Kunci SSH supaya password Contabo cukup diketik sekali
[ -f "$HOME/.ssh/id_ed25519" ] || ssh-keygen -t ed25519 -N "" -f "$HOME/.ssh/id_ed25519" -q
ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new "$DEST" true 2>/dev/null || ssh-copy-id -o StrictHostKeyChecking=accept-new "$DEST"

echo "1/4 Mengambil file yang hanya ada di S3..."
(cd "$APP/backend" && node ../infra/contabo/s3-ke-disk.js) || echo "   (dilewati)"

echo "2/4 Menyalin database..."
sudo -u postgres pg_dump -Fc amora > "$TMP/amora.dump"
ls -lh "$TMP/amora.dump" | awk '{print "   ukuran: "$5}'

echo "3/4 Menyalin kode, .env, dan foto..."
rsync -az --delete --exclude node_modules "$APP/" "$DEST:/home/ubuntu/ngedate/"

echo "4/4 Menyalin LiveKit, Caddy, crontab, dan file yang disebut di .env..."
crontab -l > "$TMP/crontab.txt" 2>/dev/null || true
EXTRA=()
while IFS= read -r f; do [ -f "$f" ] && EXTRA+=("$f") && echo "   file .env: $f"; done < <(grep -E '^[A-Z0-9_]+=/' "$APP/backend/.env" | cut -d= -f2- | tr -d '"'"'")
sudo tar czf "$TMP/server-files.tgz" /opt/livekit /etc/caddy/Caddyfile "${EXTRA[@]}" 2>/dev/null || echo "   PERINGATAN: sebagian file LiveKit/Caddy tidak ditemukan"
sudo chown "$USER" "$TMP/server-files.tgz"
rsync -az "$TMP/amora.dump" "$TMP/server-files.tgz" "$TMP/crontab.txt" "$DEST:/root/"

echo
echo "Selesai dikirim ke $NEW. Sekarang di server Contabo jalankan:"
echo "   bash /home/ubuntu/ngedate/infra/contabo/3-pulihkan.sh"
