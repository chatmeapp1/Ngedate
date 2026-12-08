-- Kategori umpan balik ala layanan pelanggan
ALTER TABLE feedback DROP CONSTRAINT IF EXISTS feedback_category_check;
ALTER TABLE feedback ADD CONSTRAINT feedback_category_check
  CHECK (category IN ('payment', 'video', 'account', 'report', 'bug', 'suggestion', 'other'));
