-- Lucky Gift (jackpot): gift bertanda jackpot memberi pengirim kesempatan menang koin kembali (harga x pengali).
ALTER TABLE gifts ADD COLUMN IF NOT EXISTS jackpot BOOLEAN NOT NULL DEFAULT false;

-- Hitungan tap kosong berturut-turut per pengguna (untuk jaminan menang kecil)
CREATE TABLE IF NOT EXISTS jackpot_streaks (
  user_id BIGINT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  dry     INTEGER NOT NULL DEFAULT 0
);

-- Catatan setiap pengiriman gift jackpot (satu baris per kirim, bisa berisi banyak undian karena combo)
CREATE TABLE IF NOT EXISTS jackpot_draws (
  id            BIGSERIAL PRIMARY KEY,
  user_id       BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  host_id       BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  gift_id       BIGINT      NOT NULL REFERENCES gifts (id),
  price         BIGINT      NOT NULL,   -- harga satu gift
  count         INTEGER     NOT NULL,   -- jumlah undian (combo)
  paid          BIGINT      NOT NULL,   -- koin yang dibayar
  host_diamonds BIGINT      NOT NULL,
  win_coins     BIGINT      NOT NULL,   -- koin kemenangan yang dikembalikan ke pengirim
  hits          INTEGER     NOT NULL,   -- jumlah undian yang menang
  best_mult     INTEGER     NOT NULL DEFAULT 0,
  context       VARCHAR(8)  NOT NULL CHECK (context IN ('chat', 'live')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jackpot_draws_user_idx ON jackpot_draws (user_id, created_at DESC);
