-- Level gaji pokok host (A, S, SS): syarat jam, target pendapatan, dan gaji per level.
-- Naik/turun satu level tiap Senin 00:00 WIB berdasarkan target minggu lalu (lihat services/salary.js rollLevels).
CREATE TABLE IF NOT EXISTS salary_levels (
  code            TEXT        PRIMARY KEY,
  rank            INTEGER     NOT NULL UNIQUE,
  minutes_per_day INTEGER     NOT NULL CHECK (minutes_per_day BETWEEN 1 AND 1440),
  days_required   INTEGER     NOT NULL CHECK (days_required BETWEEN 1 AND 7),
  income_target   INTEGER     NOT NULL CHECK (income_target >= 0),
  reward          INTEGER     NOT NULL CHECK (reward >= 0),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO salary_levels (code, rank, minutes_per_day, days_required, income_target, reward) VALUES
  ('A', 1, 180, 5, 30000, 50000),
  ('S', 2, 120, 5, 100000, 150000),
  ('SS', 3, 120, 5, 200000, 250000)
ON CONFLICT (code) DO NOTHING;

-- Host program yang punya level mengikuti angka levelnya. level NULL = angka manual (cara lama).
ALTER TABLE host_salary ADD COLUMN IF NOT EXISTS level TEXT REFERENCES salary_levels (code);
-- Senin (WIB) minggu terakhir saat level host dievaluasi; mencegah evaluasi dua kali
ALTER TABLE host_salary ADD COLUMN IF NOT EXISTS level_week DATE;

CREATE TABLE IF NOT EXISTS salary_level_log (
  id          BIGSERIAL   PRIMARY KEY,
  host_id     BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  week_start  DATE        NOT NULL,
  from_level  TEXT,
  to_level    TEXT        NOT NULL,
  income      BIGINT      NOT NULL DEFAULT 0,
  target      INTEGER     NOT NULL DEFAULT 0,
  reason      TEXT        NOT NULL, -- up | down | stay | admin
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS salary_level_log_host ON salary_level_log (host_id, id DESC);
