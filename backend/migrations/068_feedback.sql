-- Umpan balik pengguna/host ke admin; admin membalas dari panel admin.
CREATE TABLE IF NOT EXISTS feedback (
  id          BIGSERIAL   PRIMARY KEY,
  user_id     BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  category    TEXT        NOT NULL DEFAULT 'other' CHECK (category IN ('bug', 'suggestion', 'payment', 'other')),
  message     TEXT        NOT NULL,
  status      TEXT        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'replied')),
  reply       TEXT,
  replied_by  BIGINT      REFERENCES users (id) ON DELETE SET NULL,
  replied_at  TIMESTAMPTZ,
  user_seen   BOOLEAN     NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS feedback_user_idx ON feedback (user_id, id DESC);
CREATE INDEX IF NOT EXISTS feedback_status_idx ON feedback (status, id DESC);
