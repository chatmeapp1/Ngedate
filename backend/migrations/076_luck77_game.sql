-- Game "Luck 77" (roda 8 segmen, 3 kotak): ronde bergulir global, taruhan koin di slot, hasil diundi server
CREATE TABLE IF NOT EXISTS luck_rounds (
  id          BIGSERIAL PRIMARY KEY,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  bet_until   TIMESTAMPTZ NOT NULL,      -- taruhan ditutup, roda berputar
  ends_at     TIMESTAMPTZ NOT NULL,      -- ronde berikutnya mulai
  result      SMALLINT,                  -- slot pemenang (0-2), diisi saat taruhan ditutup
  settled     BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS luck_rounds_ends_idx ON luck_rounds (ends_at DESC);

CREATE TABLE IF NOT EXISTS luck_bets (
  id          BIGSERIAL PRIMARY KEY,
  round_id    BIGINT   NOT NULL REFERENCES luck_rounds (id) ON DELETE CASCADE,
  user_id     BIGINT   NOT NULL REFERENCES users (id),
  slot        SMALLINT NOT NULL CHECK (slot BETWEEN 0 AND 2),
  amount      BIGINT   NOT NULL CHECK (amount > 0),
  payout      BIGINT   NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS luck_bets_round_idx ON luck_bets (round_id);
CREATE INDEX IF NOT EXISTS luck_bets_user_idx ON luck_bets (user_id, created_at DESC);

ALTER TABLE luck_bets ADD COLUMN IF NOT EXISTS live_id BIGINT;
