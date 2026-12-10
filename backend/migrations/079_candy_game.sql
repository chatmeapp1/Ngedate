-- Game "Sweet Candy" (papan 5x4, kombo + putaran gratis): riwayat ronde
CREATE TABLE IF NOT EXISTS candy_spins (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT   NOT NULL REFERENCES users (id),
  bet         BIGINT   NOT NULL,
  cost        BIGINT   NOT NULL,
  win         BIGINT   NOT NULL DEFAULT 0,
  result      JSONB    NOT NULL,
  live_id     BIGINT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS candy_spins_user_idx ON candy_spins (user_id, id DESC);
