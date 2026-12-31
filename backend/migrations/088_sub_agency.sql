-- Sub-agency: agency yang mendaftar lewat tautan undangan agency lain.
-- Agency pengundang (induk) menerima sub_agency_rate (bawaan 2%) dari setiap komisi sub-agency, dipotong dari komisi sub-agency itu.
ALTER TABLE agencies ADD COLUMN IF NOT EXISTS parent_id BIGINT REFERENCES agencies (id);
-- Sisa pecahan bagian induk (komisi kecil, mis. 2% dari 3 diamond) dikumpulkan supaya tidak hilang karena pembulatan
ALTER TABLE agencies ADD COLUMN IF NOT EXISTS parent_frac NUMERIC(14, 6) NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS agencies_parent_idx ON agencies (parent_id) WHERE parent_id IS NOT NULL;

-- Baris komisi induk menyimpan sub-agency asalnya (host_id = host sub-agency yang menghasilkan komisi)
ALTER TABLE agency_earnings ADD COLUMN IF NOT EXISTS sub_agency_id BIGINT REFERENCES agencies (id);
CREATE INDEX IF NOT EXISTS agency_earnings_sub_idx ON agency_earnings (agency_id, sub_agency_id) WHERE sub_agency_id IS NOT NULL;

-- Pendaftaran agency dari tautan undangan; aktif setelah disetujui admin
CREATE TABLE IF NOT EXISTS agency_applications (
  id             BIGSERIAL PRIMARY KEY,
  parent_id      BIGINT       NOT NULL REFERENCES agencies (id),
  name           VARCHAR(80)  NOT NULL,
  contact        VARCHAR(120) NOT NULL,
  username       VARCHAR(40)  NOT NULL,
  password_hash  TEXT         NOT NULL,
  country_code   CHAR(2)      NOT NULL DEFAULT 'ID',
  status         VARCHAR(10)  NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  agency_id      BIGINT       REFERENCES agencies (id),
  note           VARCHAR(200),
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),
  reviewed_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS agency_applications_status_idx ON agency_applications (status, id DESC);
CREATE INDEX IF NOT EXISTS agency_applications_parent_idx ON agency_applications (parent_id, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS agency_applications_pending_username_idx ON agency_applications (lower(username)) WHERE status = 'pending';
