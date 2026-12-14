-- User translation language preference (NULL means follow interface locale).
-- Incremental on 007. Statements are idempotent.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS translation_locale text;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_translation_locale_check;
ALTER TABLE users
  ADD CONSTRAINT users_translation_locale_check
  CHECK (translation_locale IS NULL OR translation_locale IN ('zh-CN', 'en', 'ja'));
