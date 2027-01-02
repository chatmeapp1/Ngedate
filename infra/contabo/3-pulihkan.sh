#!/usr/bin/env bash
# Jalankan di server BARU Contabo, sebagai root, setelah 2-kirim-data.sh:
#   bash /home/ubuntu/ngedate/infra/contabo/3-pulihkan.sh
# Memulihkan database (database LAMA DI SERVER BARU INI ditimpa), memasang paket, menjalankan backend, LiveKit, dan Caddy.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Jalankan sebagai root"; exit 1; }
APP=/home/ubuntu/ngedate
ENV="$APP/backend/.env"
[ -f /root/amora.dump ] && [ -f "$ENV" ] || { echo "Data belum dikirim. Jalankan 2-kirim-data.sh di server lama dulu."; exit 1; }
chown -R ubuntu:ubuntu /home/ubuntu

# Baca user/password/nama database dari .env tanpa menampilkannya
mapfile -t DB < <(python3 - "$ENV" <<'PY'
import sys, urllib.parse
for line in open(sys.argv[1]):
    if line.startswith('DATABASE_URL='):
        u = urllib.parse.urlparse(line.split('=', 1)[1].strip().strip('"\''))
        print(urllib.parse.unquote(u.username or '')); print(urllib.parse.unquote(u.password or ''))
        print(u.path.lstrip('/')); print(u.hostname or '')
PY
)
DBUSER="${DB[0]}"; DBPASS="${DB[1]}"; DBNAME="${DB[2]}"; DBHOST="${DB[3]}"
case "$DBHOST" in localhost|127.0.0.1) ;; *) echo "DATABASE_URL tidak menunjuk ke localhost ($DBHOST). Hentikan."; exit 1;; esac

echo "1/5 Memulihkan database $DBNAME..."
sudo -H -u ubuntu pm2 stop amora >/dev/null 2>&1 || true
sudo -u postgres psql -q -v ON_ERROR_STOP=1 -v u="$DBUSER" -v p="$DBPASS" -v d="$DBNAME" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN', :'u') WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'u') \gexec
SELECT format('ALTER ROLE %I LOGIN PASSWORD %L', :'u', :'p') \gexec
SELECT format('DROP DATABASE IF EXISTS %I WITH (FORCE)', :'d') \gexec
SELECT format('CREATE DATABASE %I OWNER %I', :'d', :'u') \gexec
SQL
sudo -u postgres pg_restore --no-owner --role="$DBUSER" -d "$DBNAME" < /root/amora.dump
sudo -u postgres psql -d "$DBNAME" -Atc "SELECT '   pengguna: ' || count(*) FROM users"

echo "2/5 File LiveKit, Caddy, dan .env tambahan..."
tar xzf /root/server-files.tgz -C /
# S3 memakai IAM Role AWS yang tidak ada di Contabo: simpan di disk saja
sed -i 's/^MEDIA_S3_BUCKET=/# MEDIA_S3_BUCKET=/' "$ENV"
chown -R ubuntu:ubuntu /home/ubuntu

echo "3/5 Memasang paket backend..."
sudo -H -u ubuntu bash -lc "cd $APP/backend && npm ci --omit=dev --no-audit --no-fund"

echo "4/5 Menjalankan backend (PM2)..."
sudo -H -u ubuntu bash -lc "cd $APP/backend && (pm2 restart amora --update-env || pm2 start src/server.js --name amora) && pm2 save"
env PATH="$PATH" pm2 startup systemd -u ubuntu --hp /home/ubuntu >/dev/null
[ -s /root/crontab.txt ] && [ ! -f /home/ubuntu/.crontab-dipasang ] && crontab -u ubuntu /root/crontab.txt && touch /home/ubuntu/.crontab-dipasang || true

echo "5/5 Menjalankan LiveKit dan Caddy..."
docker rm -f livekit >/dev/null 2>&1 || true
docker run -d --name livekit --restart unless-stopped --network host \
  -v /opt/livekit/livekit.yaml:/livekit.yaml livekit/livekit-server --config /livekit.yaml >/dev/null
systemctl restart caddy

# Backup harian jam 03:30
install -m 755 "$APP/infra/contabo/backup-harian.sh" /usr/local/bin/amora-backup
echo "30 3 * * * root /usr/local/bin/amora-backup" > /etc/cron.d/amora-backup

sleep 5
echo
echo "Cek backend : $(curl -s http://127.0.0.1:3000/health || echo GAGAL)"
echo "Cek LiveKit : $(curl -s http://127.0.0.1:7880 || echo GAGAL)"
echo "Kalau keduanya OK, server baru siap. Pindahkan DNS saat data terakhir sudah dikirim (lihat README)."
