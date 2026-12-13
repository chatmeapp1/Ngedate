-- Dinding hadiah profil host ikut menghitung gift dari siaran live: cari siaran per host dengan cepat
CREATE INDEX IF NOT EXISTS live_streams_host_idx ON live_streams (host_id);
