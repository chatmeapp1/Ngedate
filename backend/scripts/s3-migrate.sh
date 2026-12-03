#!/usr/bin/env bash
# Salin SEMUA file media yang sudah ada di server ke bucket S3 media (sekali jalan, aman diulang).
# Pakai: MEDIA_S3_BUCKET=amora-media-staging bash ~/ngedate/backend/scripts/s3-migrate.sh
# File lama tidak dihapus dari server; yang sudah ada di S3 dan tidak berubah dilewati.
set -euo pipefail
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
B="${MEDIA_S3_BUCKET:?Isi MEDIA_S3_BUCKET dulu, mis. MEDIA_S3_BUCKET=amora-media-staging}"
UP="${UPLOAD_DIR:-$APP_DIR/uploads}"
PR="${PRIVATE_DIR:-$APP_DIR/private-media}"
command -v aws >/dev/null || { echo "aws cli belum terpasang: sudo snap install aws-cli --classic"; exit 1; }
[ -d "$UP" ] && aws s3 sync "$UP" "s3://$B/uploads/" --only-show-errors && echo "uploads -> S3 ok"
[ -d "$PR" ] && aws s3 sync "$PR" "s3://$B/private/" --only-show-errors && echo "private-media -> S3 ok"
echo "Jumlah objek di S3:"
aws s3 ls "s3://$B/" --recursive --summarize | tail -2
