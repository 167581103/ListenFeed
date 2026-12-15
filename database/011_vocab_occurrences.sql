-- Cross-card inverted index from canonical vocab entries to exact sentence tokens and audio spans (Phase 3).
-- Incremental on 010. Statements are idempotent.

CREATE TABLE IF NOT EXISTS vocab_occurrences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vocab_id uuid NOT NULL REFERENCES vocab_entries(id) ON DELETE CASCADE,
  feed_item_id uuid NOT NULL REFERENCES feed_items(id) ON DELETE CASCADE,
  visibility text NOT NULL CHECK (visibility IN ('public', 'private')),
  owner_id uuid REFERENCES users(id) ON DELETE CASCADE,
  line_position integer NOT NULL CHECK (line_position >= 0),
  token_index integer NOT NULL CHECK (token_index >= 0),
  surface text NOT NULL,
  form_id text,
  sense_index integer NOT NULL DEFAULT 0 CHECK (sense_index >= 0),
  line_text text NOT NULL,
  line_translation jsonb,
  start_ms integer,
  end_ms integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vocab_occurrences_scope_owner_check CHECK (
    (visibility = 'public' AND owner_id IS NULL)
    OR (visibility = 'private' AND owner_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS vocab_occurrences_item_pos_uidx
  ON vocab_occurrences (feed_item_id, line_position, token_index);

CREATE INDEX IF NOT EXISTS vocab_occurrences_vocab_scope_idx
  ON vocab_occurrences (vocab_id, visibility, owner_id, sense_index);

CREATE INDEX IF NOT EXISTS vocab_occurrences_item_idx
  ON vocab_occurrences (feed_item_id);
