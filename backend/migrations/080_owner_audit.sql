-- Owner vs Admin biasa: owner boleh semua (uang, pengaturan, akun admin); admin biasa hanya moderasi.
-- is_limited = true -> Admin biasa (moderasi saja). Default false: semua admin yang sudah ada tetap Owner.
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_limited BOOLEAN NOT NULL DEFAULT false;

-- Catatan aktivitas admin (aksi yang mengubah data)
CREATE TABLE IF NOT EXISTS admin_audit (
  id         BIGSERIAL PRIMARY KEY,
  admin_id   BIGINT NOT NULL REFERENCES users (id),
  method     TEXT   NOT NULL,
  path       TEXT   NOT NULL,
  status     INT    NOT NULL,
  ip         TEXT,
  detail     TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_audit_created_idx ON admin_audit (id DESC);
CREATE INDEX IF NOT EXISTS admin_audit_admin_idx ON admin_audit (admin_id, id DESC);
