-- Jatah kemenangan besar Lucky Gift per hari: tiap hari (WIB) dibuat N jadwal di jam acak; kiriman Lucky x1 pertama
-- setelah jadwal tiba mendapat pengali besar (jackpot_big_mult).
CREATE TABLE IF NOT EXISTS jackpot_big_slots (
  id         BIGSERIAL PRIMARY KEY,
  day        DATE        NOT NULL,
  release_at TIMESTAMPTZ NOT NULL,
  user_id    BIGINT      REFERENCES users (id),
  gift_id    BIGINT,
  mult       INT,
  win        BIGINT,
  claimed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS jackpot_big_slots_day_idx ON jackpot_big_slots (day, release_at);
