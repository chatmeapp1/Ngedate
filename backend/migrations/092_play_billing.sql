-- Top up lewat Google Play Billing: token pembelian Google disimpan supaya satu pembelian hanya bisa dipakai sekali
ALTER TABLE topup_orders ADD COLUMN IF NOT EXISTS purchase_token TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS topup_orders_purchase_token_uq ON topup_orders (purchase_token) WHERE purchase_token IS NOT NULL;
