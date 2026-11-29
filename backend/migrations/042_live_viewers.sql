-- Penonton unik per siaran live (untuk ringkasan "Live berakhir")
CREATE TABLE IF NOT EXISTS live_viewers (
  stream_id BIGINT      NOT NULL REFERENCES live_streams (id) ON DELETE CASCADE,
  user_id   BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  first_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (stream_id, user_id)
);
