-- Papan peringkat: catat gift apa dan berapa banyak di tiap kiriman gift live
ALTER TABLE live_gift_log ADD COLUMN IF NOT EXISTS gift_id BIGINT REFERENCES gifts (id) ON DELETE SET NULL;
ALTER TABLE live_gift_log ADD COLUMN IF NOT EXISTS gift_count INTEGER NOT NULL DEFAULT 1;
