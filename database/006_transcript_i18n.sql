-- Optional per-locale speaker, translation, and terms for transcript lines.
-- Incremental on 005. Older rows keep NULL and continue using single-language columns.

ALTER TABLE transcript_lines
  ADD COLUMN IF NOT EXISTS i18n jsonb;
