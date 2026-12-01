-- Bukti siaran: foto tangkapan layar host saat live (diminta admin atau otomatis saat host sunyi/tidak aktif)
CREATE TABLE IF NOT EXISTS live_snapshots (
  id         BIGSERIAL PRIMARY KEY,
  stream_id  BIGINT      NOT NULL REFERENCES live_streams (id) ON DELETE CASCADE,
  host_id    BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  url        TEXT        NOT NULL,
  reason     VARCHAR(12) NOT NULL DEFAULT 'manual',  -- manual | auto | prompt
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS live_snapshots_stream_idx ON live_snapshots (stream_id, created_at DESC);
CREATE INDEX IF NOT EXISTS live_snapshots_created_idx ON live_snapshots (created_at);
