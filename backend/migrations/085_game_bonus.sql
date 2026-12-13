-- Bonus beruntung game live: bila hari ini pemain sudah banyak bertaruh tetapi kemenangannya jauh di bawah taruhan,
-- sebagian dikembalikan sebagai bonus (dicatat di sini dan dihitung sebagai kemenangan)

CREATE TABLE IF NOT EXISTS game_bonuses (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT      NOT NULL REFERENCES users (id),
  amount     BIGINT      NOT NULL CHECK (amount > 0),
  spent      BIGINT      NOT NULL,
  won        BIGINT      NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS game_bonuses_user_idx ON game_bonuses (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS candy_spins_user_created_idx ON candy_spins (user_id, created_at);
CREATE INDEX IF NOT EXISTS gem_spins_user_created_idx ON gem_spins (user_id, created_at);
CREATE INDEX IF NOT EXISTS slots_spins_user_created_idx ON slots_spins (user_id, created_at);
CREATE INDEX IF NOT EXISTS park_bets_user_created_idx ON park_bets (user_id, created_at);
CREATE INDEX IF NOT EXISTS patti_bets_user_created_idx ON patti_bets (user_id, created_at);
