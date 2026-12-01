-- Hadiah peringkat mingguan: juara pengirim gift dan host teratas minggu lalu (Senin-Minggu WIB) mendapat hadiah, sekali per minggu
CREATE TABLE IF NOT EXISTS weekly_rank_runs (
  week_start DATE        NOT NULL,
  type       VARCHAR(8)  NOT NULL CHECK (type IN ('senders', 'hosts')),
  done_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (week_start, type)
);
CREATE TABLE IF NOT EXISTS weekly_rank_rewards (
  week_start DATE        NOT NULL,
  type       VARCHAR(8)  NOT NULL CHECK (type IN ('senders', 'hosts')),
  rank       SMALLINT    NOT NULL,
  user_id    BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  score      BIGINT      NOT NULL,
  reward     TEXT        NOT NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (week_start, type, rank)
);
