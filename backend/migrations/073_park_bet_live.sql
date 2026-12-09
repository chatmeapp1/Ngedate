-- Room live tempat taruhan Taman dipasang: pengumuman kemenangan hanya dikirim ke room itu
ALTER TABLE park_bets ADD COLUMN IF NOT EXISTS live_id BIGINT;
