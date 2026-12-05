-- Tugas mingguan host (dikelola admin): target pendapatan diamond dalam seminggu (Senin-Minggu WIB), hadiah koin.
CREATE TABLE IF NOT EXISTS host_weekly_tasks (
  id          BIGSERIAL PRIMARY KEY,
  title       VARCHAR(120) NOT NULL,
  target      BIGINT      NOT NULL CHECK (target > 0),
  reward_coin INTEGER     NOT NULL CHECK (reward_coin >= 0),
  sort_order  INTEGER     NOT NULL DEFAULT 0,
  active      BOOLEAN     NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Klaim per minggu: week = tanggal Senin (WIB) minggu tersebut
CREATE TABLE IF NOT EXISTS host_weekly_claims (
  host_id    BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  task_id    BIGINT      NOT NULL REFERENCES host_weekly_tasks (id) ON DELETE CASCADE,
  week       DATE        NOT NULL,
  reward     INTEGER     NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (host_id, task_id, week)
);
INSERT INTO host_weekly_tasks (title, target, reward_coin, sort_order)
SELECT 'Pendapatan 100.000 diamond', 100000, 13000, 1
WHERE NOT EXISTS (SELECT 1 FROM host_weekly_tasks);
