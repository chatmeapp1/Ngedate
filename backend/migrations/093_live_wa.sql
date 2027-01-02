-- Buka WhatsApp host di room live: host memasang target koin per siaran; penonton yang total gift-nya di siaran itu
-- mencapai target mendapat nomor WA host (NULL = fitur mati untuk siaran ini)
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS wa_target BIGINT CHECK (wa_target IS NULL OR wa_target > 0);

CREATE TABLE IF NOT EXISTS live_wa_unlocks (
  stream_id    BIGINT      NOT NULL REFERENCES live_streams (id) ON DELETE CASCADE,
  user_id      BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  unlocked_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (stream_id, user_id)
);
