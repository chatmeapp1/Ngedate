-- Notifikasi ke pengikut saat host mulai live: sekali per siaran, dan jeda antar siaran per host
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS followers_notified_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_live_notify_at TIMESTAMPTZ;
-- Data tambahan notifikasi (mis. id siaran untuk dibuka saat diketuk)
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS data JSONB;
