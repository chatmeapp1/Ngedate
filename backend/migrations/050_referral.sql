-- Kode undangan pengguna: tiap pengguna punya kode; pengguna baru memasukkan kode temannya sekali
ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_code VARCHAR(12);
CREATE UNIQUE INDEX IF NOT EXISTS users_referral_code_idx ON users (referral_code) WHERE referral_code IS NOT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_by BIGINT REFERENCES users (id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_at TIMESTAMPTZ;
-- Kapan hadiah untuk pengundang dibayar (setelah teman top up pertama); null = belum
ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_reward_paid_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS users_referred_by_idx ON users (referred_by) WHERE referred_by IS NOT NULL;
