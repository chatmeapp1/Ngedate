-- Battle PK antar host: dua host live saling adu gift selama beberapa menit
CREATE TABLE IF NOT EXISTS live_pk (
  id         BIGSERIAL PRIMARY KEY,
  a_stream_id BIGINT NOT NULL REFERENCES live_streams (id) ON DELETE CASCADE,  -- pengundang
  b_stream_id BIGINT NOT NULL REFERENCES live_streams (id) ON DELETE CASCADE,  -- yang diundang
  a_host_id  BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  b_host_id  BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  status     VARCHAR(10) NOT NULL DEFAULT 'invited',  -- invited | active | ended | declined | cancelled | expired
  score_a    BIGINT NOT NULL DEFAULT 0,               -- total koin gift yang diterima sisi A selama PK
  score_b    BIGINT NOT NULL DEFAULT 0,
  winner     VARCHAR(5),                              -- a | b | draw
  invite_until TIMESTAMPTZ NOT NULL,
  started_at TIMESTAMPTZ,
  ends_at    TIMESTAMPTZ,
  ended_at   TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS live_pk_a_idx ON live_pk (a_stream_id, status);
CREATE INDEX IF NOT EXISTS live_pk_b_idx ON live_pk (b_stream_id, status);
CREATE INDEX IF NOT EXISTS live_pk_status_idx ON live_pk (status, ends_at);
CREATE TABLE IF NOT EXISTS live_pk_support (
  pk_id      BIGINT NOT NULL REFERENCES live_pk (id) ON DELETE CASCADE,
  user_id    BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  stream_id  BIGINT NOT NULL REFERENCES live_streams (id) ON DELETE CASCADE,
  coins      BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (pk_id, user_id)
);
CREATE INDEX IF NOT EXISTS live_pk_support_user_idx ON live_pk_support (user_id, updated_at);
