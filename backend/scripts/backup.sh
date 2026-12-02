#!/usr/bin/env bash
# Cadangan harian Amora: database + foto/video pengguna (uploads/ dan private-media/).
#
# Pakai (di server):   bash ~/ngedate/backend/scripts/backup.sh
# Cron harian:         30 3 * * * bash $HOME/ngedate/backend/scripts/backup.sh >> $HOME/backup/backup.log 2>&1
#
# Pengaturan lewat environment (semua opsional):
#   BACKUP_DIR        folder tujuan                  (default: $HOME/backup)
#   DB_NAME           nama database                  (default: amora)
#   KEEP_DAYS         lama menyimpan dump database   (default: 7)
#   BACKUP_S3_BUCKET  bila diisi (dan aws cli ada), salinan juga dikirim ke s3://BUCKET/amora/
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="${BACKUP_DIR:-$HOME/backup}"
DB="${DB_NAME:-amora}"
KEEP="${KEEP_DAYS:-7}"
STAMP="$(date +%F)"

mkdir -p "$DEST/db" "$DEST/files"
echo "[$(date '+%F %T')] mulai"

# 1) Database (dump terkompres; ditulis ke file sementara dulu supaya tidak ada file setengah jadi)
TMP="$DEST/db/.amora-$STAMP.sql.gz.tmp"
trap 'rm -f "$TMP"' EXIT
sudo -u postgres pg_dump "$DB" | gzip > "$TMP"
[ -s "$TMP" ] || { echo "GAGAL: dump database kosong"; rm -f "$TMP"; exit 1; }
mv "$TMP" "$DEST/db/amora-$STAMP.sql.gz"
find "$DEST/db" -name 'amora-*.sql.gz' -mtime +"$KEEP" -delete
echo "database ok: $(du -h "$DEST/db/amora-$STAMP.sql.gz" | cut -f1)"

# 2) Foto & video: salin yang baru saja (tidak menghapus di cadangan bila file asli dihapus)
copy_dir() {  # copy_dir <nama> <folder sumber>
  local name="$1" src="$2"
  if [ -d "$src" ]; then
    mkdir -p "$DEST/files/$name"
    if command -v rsync >/dev/null 2>&1; then rsync -a "$src"/ "$DEST/files/$name"/; else cp -au "$src"/. "$DEST/files/$name"/; fi
    echo "$name ok: $(du -sh "$DEST/files/$name" | cut -f1)"
  else
    echo "$name: folder tidak ada ($src), dilewati"
  fi
}
copy_dir uploads "${UPLOAD_DIR:-$APP_DIR/uploads}"
copy_dir private-media "${PRIVATE_DIR:-$APP_DIR/private-media}"

# 3) Salinan keluar server (opsional)
if [ -n "${BACKUP_S3_BUCKET:-}" ]; then
  if command -v aws >/dev/null 2>&1; then
    aws s3 sync "$DEST" "s3://$BACKUP_S3_BUCKET/amora/" --only-show-errors && echo "s3 ok"
  else
    echo "PERINGATAN: BACKUP_S3_BUCKET diisi tetapi aws cli belum terpasang"
  fi
fi

echo "[$(date '+%F %T')] selesai"
