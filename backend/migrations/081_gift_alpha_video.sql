-- Video gift alpha asli (dua sisi: warna + mask hitam-putih) untuk pemutar alpha di app.
-- animation_url tetap berisi versi berlatar hitam (untuk APK lama / mode blend).
ALTER TABLE gifts ADD COLUMN IF NOT EXISTS animation_alpha_url TEXT;
ALTER TABLE gifts ADD COLUMN IF NOT EXISTS animation_alpha_layout TEXT;
