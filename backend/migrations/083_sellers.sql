-- Seller koin: akun user yang ditunjuk admin untuk menjual koin dengan transfer dari saldonya sendiri

ALTER TABLE users ADD COLUMN IF NOT EXISTS is_seller BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS seller_transfers (
  id         BIGSERIAL PRIMARY KEY,
  seller_id  BIGINT      NOT NULL REFERENCES users (id),
  user_id    BIGINT      NOT NULL REFERENCES users (id),
  amount     BIGINT      NOT NULL CHECK (amount > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS seller_transfers_seller_idx ON seller_transfers (seller_id, id DESC);
CREATE INDEX IF NOT EXISTS seller_transfers_user_idx ON seller_transfers (user_id, id DESC);
