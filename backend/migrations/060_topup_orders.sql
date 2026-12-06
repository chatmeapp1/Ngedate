-- Pesanan top up koin lewat Midtrans (Snap). order_id dikirim ke Midtrans; status mengikuti notifikasi.
CREATE TABLE IF NOT EXISTS topup_orders (
  order_id     TEXT        PRIMARY KEY,
  user_id      BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  package_id   BIGINT,
  coins        BIGINT      NOT NULL,
  amount       BIGINT      NOT NULL,                       -- Rupiah
  status       TEXT        NOT NULL DEFAULT 'pending',     -- pending | paid | failed | expired
  snap_token   TEXT,
  redirect_url TEXT,
  payment_type TEXT,
  bonus_coins  INTEGER     NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS topup_orders_user_idx ON topup_orders (user_id, created_at DESC);
