-- Penyedia video tiap siaran (agora / livekit / mediamtx). NULL = mengikuti LIVE_PROVIDER server.
-- Dipakai untuk uji LiveKit dengan akun host tertentu (LIVEKIT_TEST_HOSTS) tanpa mengganti penyedia semua host.
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS provider text;
