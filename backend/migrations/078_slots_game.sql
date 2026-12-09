-- Game "Slot 77" (3 gulungan): riwayat putaran
CREATE TABLE IF NOT EXISTS slots_spins (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT   NOT NULL REFERENCES users (id),
  bet         BIGINT   NOT NULL,
  win         BIGINT   NOT NULL DEFAULT 0,
  result      JSONB    NOT NULL,
  live_id     BIGINT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS slots_spins_user_idx ON slots_spins (user_id, id DESC);
