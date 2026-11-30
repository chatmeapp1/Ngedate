-- Gift khusus VIP: level VIP minimum untuk mengirim (0 = semua pengguna boleh)
ALTER TABLE gifts ADD COLUMN IF NOT EXISTS vip_min SMALLINT NOT NULL DEFAULT 0 CHECK (vip_min BETWEEN 0 AND 5);
