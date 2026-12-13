-- Stok koin seller terpisah dari saldo koin pribadi (koin game/gift tidak bercampur dengan koin untuk dijual)

ALTER TABLE users ADD COLUMN IF NOT EXISTS seller_coins BIGINT NOT NULL DEFAULT 0 CHECK (seller_coins >= 0);

CREATE TABLE IF NOT EXISTS seller_stock_log (
  id            BIGSERIAL PRIMARY KEY,
  seller_id     BIGINT      NOT NULL REFERENCES users (id),
  amount        BIGINT      NOT NULL,           -- + stok masuk, - stok keluar
  balance_after BIGINT      NOT NULL,
  reason        VARCHAR(20) NOT NULL,           -- admin_add | admin_sub | transfer
  transfer_id   BIGINT      REFERENCES seller_transfers (id),
  admin_id      BIGINT      REFERENCES users (id),
  note          VARCHAR(200),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS seller_stock_log_seller_idx ON seller_stock_log (seller_id, id DESC);
