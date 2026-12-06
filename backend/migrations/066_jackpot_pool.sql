-- Kolam hadiah Lucky Gift: sebagian koin tiap kiriman masuk kolam, kemenangan dibayar dari kolam.
-- Dengan begitu total hadiah tidak pernah melebihi yang masuk (RTP terjaga walau dalam sehari).
CREATE TABLE IF NOT EXISTS jackpot_pool (
  id         SMALLINT    PRIMARY KEY CHECK (id = 1),
  balance    BIGINT      NOT NULL DEFAULT 0 CHECK (balance >= 0),
  in_total   BIGINT      NOT NULL DEFAULT 0,
  out_total  BIGINT      NOT NULL DEFAULT 0,
  seed_total BIGINT      NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO jackpot_pool (id) VALUES (1) ON CONFLICT DO NOTHING;
