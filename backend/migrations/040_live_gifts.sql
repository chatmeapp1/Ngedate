-- Gift di live: total koin yang dikirim penonton dan diamond yang diterima host selama siaran (untuk riwayat siaran)
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS gift_coins BIGINT NOT NULL DEFAULT 0;
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS gift_diamonds BIGINT NOT NULL DEFAULT 0;
