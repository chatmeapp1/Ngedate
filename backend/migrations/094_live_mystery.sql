-- Host Misteri: wajah host dipixel untuk penonton, terbuka bertahap (5 tahap) seiring total gift room mencapai target.
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS mystery_target BIGINT CHECK (mystery_target IS NULL OR mystery_target > 0);
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS mystery_started_at TIMESTAMPTZ;
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS mystery_stage SMALLINT NOT NULL DEFAULT 0;
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS mystery_revealed_at TIMESTAMPTZ;
