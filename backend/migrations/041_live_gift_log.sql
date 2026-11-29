-- Kontribusi gift tiap penonton per siaran live (koin yang dikirim dan diamond yang diterima host)
CREATE TABLE IF NOT EXISTS live_gift_log (
  id            BIGSERIAL PRIMARY KEY,
  stream_id     BIGINT      NOT NULL REFERENCES live_streams (id) ON DELETE CASCADE,
  user_id       BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  coins         BIGINT      NOT NULL,
  host_diamonds BIGINT      NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS live_gift_log_stream_idx ON live_gift_log (stream_id, user_id);
