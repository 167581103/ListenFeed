-- Optional card-level glossary and sentence-level clickable tokens for word lookup.
-- Incremental on 008. Statements are idempotent.

ALTER TABLE feed_items
  ADD COLUMN IF NOT EXISTS glossary jsonb;

ALTER TABLE transcript_lines
  ADD COLUMN IF NOT EXISTS tokens jsonb;
