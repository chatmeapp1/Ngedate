-- Room tiket: host mengunci room dengan satu gift sebagai tiket; penonton yang sudah membayar dicatat per siaran
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS ticket_gift_id BIGINT REFERENCES gifts (id);
CREATE TABLE IF NOT EXISTS live_tickets (
  stream_id  BIGINT      NOT NULL REFERENCES live_streams (id) ON DELETE CASCADE,
  user_id    BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  gift_id    BIGINT      REFERENCES gifts (id),
  paid       BIGINT      NOT NULL DEFAULT 0,  -- koin yang dibayar (0 = penonton yang sudah di dalam saat room dikunci)
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (stream_id, user_id)
);
