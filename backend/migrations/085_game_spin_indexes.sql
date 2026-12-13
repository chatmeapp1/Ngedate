-- Hari wangi / hari bau: statistik harian pemain dihitung dari tabel putaran game slot
CREATE INDEX IF NOT EXISTS candy_spins_user_created_idx ON candy_spins (user_id, created_at);
CREATE INDEX IF NOT EXISTS gem_spins_user_created_idx ON gem_spins (user_id, created_at);
CREATE INDEX IF NOT EXISTS slots_spins_user_created_idx ON slots_spins (user_id, created_at);
