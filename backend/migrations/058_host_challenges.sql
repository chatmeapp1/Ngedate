-- Daftar gift tantangan (challenge) host: gift + teks, tampil di room live
CREATE TABLE IF NOT EXISTS host_challenges (
  id         BIGSERIAL PRIMARY KEY,
  host_id    BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  gift_id    INTEGER     NOT NULL REFERENCES gifts (id) ON DELETE CASCADE,
  text       VARCHAR(60) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (host_id, gift_id)
);
CREATE INDEX IF NOT EXISTS host_challenges_host_idx ON host_challenges (host_id, id);
