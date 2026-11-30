-- Moderasi live: alasan admin saat menghentikan siaran, dan larangan siaran sementara untuk host
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS ended_note VARCHAR(200);
ALTER TABLE users ADD COLUMN IF NOT EXISTS live_banned_until TIMESTAMPTZ;
