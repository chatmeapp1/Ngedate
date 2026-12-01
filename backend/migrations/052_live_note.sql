-- Pengumuman singkat host di ruang live (mis. "Ke toilet sebentar"), tampil sebagai pil di kanan atas layar
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS note VARCHAR(60);
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS note_until TIMESTAMPTZ;
