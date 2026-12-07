-- Kolam hadiah per room live: tiap siaran punya saldo sendiri (diisi dari gift di room itu + modal awal dari kolam global).
-- Saldo room dikembalikan ke kolam global saat siaran berakhir.
ALTER TABLE jackpot_pool ADD COLUMN IF NOT EXISTS rooms_net BIGINT NOT NULL DEFAULT 0; -- koin kolam global yang sedang berada di room (modal awal dikurangi yang dikembalikan)
CREATE TABLE IF NOT EXISTS jackpot_room_pool (
  stream_id  BIGINT      PRIMARY KEY REFERENCES live_streams (id) ON DELETE CASCADE,
  host_id    BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  balance    BIGINT      NOT NULL DEFAULT 0 CHECK (balance >= 0),
  in_total   BIGINT      NOT NULL DEFAULT 0,
  out_total  BIGINT      NOT NULL DEFAULT 0,
  seed_total BIGINT      NOT NULL DEFAULT 0,
  seeded     BOOLEAN     NOT NULL DEFAULT false,
  closed     BOOLEAN     NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jackpot_room_pool_host_idx ON jackpot_room_pool (host_id, created_at DESC);
