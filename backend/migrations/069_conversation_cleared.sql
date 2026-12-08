-- "Hapus pesan yang sudah dibaca": percakapan disembunyikan per sisi (pengguna/host), isi tetap tersimpan untuk lawan bicara dan pembukuan.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS user_cleared_at TIMESTAMPTZ;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS host_cleared_at TIMESTAMPTZ;
