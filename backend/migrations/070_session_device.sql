-- Satu perangkat aktif per akun + catatan IP & device ID untuk admin.
ALTER TABLE users ADD COLUMN IF NOT EXISTS session_sid TEXT;         -- sesi aktif; token dengan sid lain ditolak (admin dikecualikan)
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_ip TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_device_id TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;
ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS sid TEXT;
CREATE TABLE IF NOT EXISTS login_events (
  id         BIGSERIAL   PRIMARY KEY,
  user_id    BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  ip         TEXT,
  device_id  TEXT,
  kind       TEXT        NOT NULL DEFAULT 'login',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_events_user_idx ON login_events (user_id, id DESC);
CREATE INDEX IF NOT EXISTS login_events_device_idx ON login_events (device_id) WHERE device_id IS NOT NULL;
