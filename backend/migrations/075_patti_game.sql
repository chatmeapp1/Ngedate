-- Game "Teen Patti" (3 tangan): ronde bergulir global, taruhan koin di salah satu tangan, kartu dibagi server
CREATE TABLE IF NOT EXISTS patti_rounds (
  id          BIGSERIAL PRIMARY KEY,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  bet_until   TIMESTAMPTZ NOT NULL,      -- taruhan ditutup, kartu dibagi
  ends_at     TIMESTAMPTZ NOT NULL,      -- ronde berikutnya mulai
  result      SMALLINT,                  -- tangan pemenang (0-2), diisi saat taruhan ditutup
  cards       JSONB,                     -- 3 tangan x 3 kartu (0-51)
  settled     BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS patti_rounds_ends_idx ON patti_rounds (ends_at DESC);

CREATE TABLE IF NOT EXISTS patti_bets (
  id          BIGSERIAL PRIMARY KEY,
  round_id    BIGINT   NOT NULL REFERENCES patti_rounds (id) ON DELETE CASCADE,
  user_id     BIGINT   NOT NULL REFERENCES users (id),
  slot        SMALLINT NOT NULL CHECK (slot BETWEEN 0 AND 2),
  amount      BIGINT   NOT NULL CHECK (amount > 0),
  payout      BIGINT   NOT NULL DEFAULT 0,
  live_id     BIGINT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS patti_bets_round_idx ON patti_bets (round_id);
CREATE INDEX IF NOT EXISTS patti_bets_user_idx ON patti_bets (user_id, created_at DESC);
