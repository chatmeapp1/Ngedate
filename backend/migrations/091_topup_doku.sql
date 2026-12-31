-- Top up lewat DOKU Checkout selain Midtrans: catat penyedia tiap pesanan
ALTER TABLE topup_orders ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'midtrans';
