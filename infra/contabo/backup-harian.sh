#!/usr/bin/env bash
# Backup harian database + foto di server Contabo. Disimpan 14 hari di /home/ubuntu/backup.
# Dipasang otomatis oleh 3-pulihkan.sh (/etc/cron.d/amora-backup, jam 03:30).
set -euo pipefail
DIR=/home/ubuntu/backup
APP=/home/ubuntu/ngedate/backend
DAY=$(date +%F)
mkdir -p "$DIR"
sudo -u postgres pg_dump -Fc amora > "$DIR/amora-$DAY.dump"
tar czf "$DIR/media-$DAY.tgz" -C "$APP" uploads private-media 2>/dev/null || true
find "$DIR" -type f -mtime +14 -delete
chown -R ubuntu:ubuntu "$DIR"
