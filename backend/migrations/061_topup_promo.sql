-- Promo top up 3 hari: bayar sekali, koin dibagi ke 3 hari (hari ke-N bisa diklaim mulai tanggal beli + N-1, WIB).
CREATE TABLE IF NOT EXISTS topup_promos (
  id                 BIGSERIAL PRIMARY KEY,
  title              VARCHAR(80) NOT NULL,
  price_idr          BIGINT      NOT NULL CHECK (price_idr > 0),
  original_price_idr BIGINT      NOT NULL CHECK (original_price_idr >= 0), -- harga coret
  day1               INTEGER     NOT NULL CHECK (day1 >= 0),
  day2               INTEGER     NOT NULL CHECK (day2 >= 0),
  day3               INTEGER     NOT NULL CHECK (day3 >= 0),
  active             BOOLEAN     NOT NULL DEFAULT true,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS promo_purchases (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  promo_id   BIGINT      NOT NULL REFERENCES topup_promos (id) ON DELETE CASCADE,
  order_id   TEXT        NOT NULL UNIQUE,
  start_date DATE        NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, promo_id)  -- satu kali beli per pengguna
);
CREATE TABLE IF NOT EXISTS promo_claims (
  purchase_id BIGINT      NOT NULL REFERENCES promo_purchases (id) ON DELETE CASCADE,
  day_no      SMALLINT    NOT NULL CHECK (day_no BETWEEN 1 AND 3),
  coins       INTEGER     NOT NULL,
  claimed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (purchase_id, day_no)
);
ALTER TABLE topup_orders ADD COLUMN IF NOT EXISTS promo_id BIGINT;
INSERT INTO topup_promos (title, price_idr, original_price_idr, day1, day2, day3)
SELECT 'Promo 3 hari', 180000, 360000, 90000, 38000, 52000
WHERE NOT EXISTS (SELECT 1 FROM topup_promos);
