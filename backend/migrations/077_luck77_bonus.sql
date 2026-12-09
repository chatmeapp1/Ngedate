-- Luck 77: bonus saat 77 menang (plum dan/atau semangka ikut menang). Bitmask: 1 = plum, 2 = semangka
ALTER TABLE luck_rounds ADD COLUMN IF NOT EXISTS bonus SMALLINT NOT NULL DEFAULT 0;
