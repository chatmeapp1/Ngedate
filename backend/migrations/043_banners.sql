-- Banner beranda (carousel otomatis di app pengguna), diunggah dan diatur dari panel admin
CREATE TABLE IF NOT EXISTS banners (
  id          BIGSERIAL PRIMARY KEY,
  title       VARCHAR(80) NOT NULL DEFAULT '',
  image_url   VARCHAR(500) NOT NULL,           -- URL penuh (unggahan admin) atau /uploads/... (bawaan)
  link_type   VARCHAR(10)  NOT NULL DEFAULT 'none' CHECK (link_type IN ('none', 'whatsapp', 'route', 'url')),
  link_value  VARCHAR(300) NOT NULL DEFAULT '',
  sort_order  INTEGER      NOT NULL DEFAULT 0,
  active      BOOLEAN      NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS banners_order_idx ON banners (active, sort_order, id);
