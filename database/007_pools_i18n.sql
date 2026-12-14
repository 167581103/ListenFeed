-- Localized metadata (label / description) for snapshot pools (channels).
-- Incremental on 006. Statements are idempotent.

ALTER TABLE pools
  ADD COLUMN IF NOT EXISTS i18n jsonb;
