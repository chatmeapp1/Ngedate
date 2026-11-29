-- Live via Agora: status siaran diketahui dari detak (heartbeat) app host, bukan dari media server
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS last_beat_at TIMESTAMPTZ;
