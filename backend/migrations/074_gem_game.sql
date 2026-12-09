-- Game "Lucky Gem" (slot): riwayat putaran
CREATE TABLE IF NOT EXISTS gem_spins (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT   NOT NULL REFERENCES users (id),
  bet         BIGINT   NOT NULL,
  extra       BOOLEAN  NOT NULL DEFAULT false,
  cost        BIGINT   NOT NULL,
  win         BIGINT   NOT NULL DEFAULT 0,
  result      JSONB    NOT NULL,
  live_id     BIGINT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS gem_spins_user_idx ON gem_spins (user_id, id DESC);
