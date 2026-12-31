-- Kursi tamu suara di live: satu penonton ikut bicara (suara saja) setelah diterima host
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS guest_user_id BIGINT REFERENCES users (id) ON DELETE SET NULL;
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS guest_muted BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS guest_since TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS live_guest_requests (
  stream_id   BIGINT      NOT NULL REFERENCES live_streams (id) ON DELETE CASCADE,
  user_id     BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (stream_id, user_id)
);
