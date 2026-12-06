-- Tugas kustom host (dikelola admin): bisa harian atau mingguan, dengan jenis syarat (metric).
ALTER TABLE host_weekly_tasks ADD COLUMN IF NOT EXISTS period TEXT NOT NULL DEFAULT 'weekly';
ALTER TABLE host_weekly_tasks ADD COLUMN IF NOT EXISTS metric TEXT NOT NULL DEFAULT 'earnings';
