-- Lucky Box: gift acak dari daftar gift. Peluang tiap gift = lucky_weight / total bobot gift aktif (bobot 0 = tidak ikut).
ALTER TABLE gifts ADD COLUMN IF NOT EXISTS lucky_weight NUMERIC(14, 6) NOT NULL DEFAULT 0 CHECK (lucky_weight >= 0);

-- Catatan setiap bukaan kotak (untuk batas harian dan audit)
CREATE TABLE IF NOT EXISTS lucky_spins (
  id            BIGSERIAL PRIMARY KEY,
  user_id       BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  host_id       BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  gift_id       BIGINT      NOT NULL REFERENCES gifts (id),
  paid_coins    BIGINT      NOT NULL,   -- harga kotak yang dibayar pengguna
  prize_value   BIGINT      NOT NULL,   -- harga gift yang keluar
  host_diamonds BIGINT      NOT NULL,   -- diamond yang diterima host
  context       VARCHAR(8)  NOT NULL CHECK (context IN ('chat', 'live')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS lucky_spins_user_idx ON lucky_spins (user_id, created_at DESC);
