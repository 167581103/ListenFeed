-- Playback mode for a snapshot pool.
-- Incremental on 011. Statements are idempotent.

ALTER TABLE pools
  ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'recommended'
  CHECK (mode IN ('recommended', 'sequential', 'interactive'));
