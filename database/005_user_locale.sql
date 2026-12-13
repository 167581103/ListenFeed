-- User interface language preference.
-- Incremental on 004. Statements are idempotent.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS locale text;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_locale_check;
ALTER TABLE users
  ADD CONSTRAINT users_locale_check
  CHECK (locale IS NULL OR locale IN ('zh-CN', 'en', 'ja'));
