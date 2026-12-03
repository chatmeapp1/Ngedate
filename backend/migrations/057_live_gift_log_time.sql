-- Peringkat per jam host: jumlahkan gift jam ini
CREATE INDEX IF NOT EXISTS live_gift_log_created_idx ON live_gift_log (created_at);
