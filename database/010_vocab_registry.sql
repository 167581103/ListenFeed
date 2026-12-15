-- Central vocabulary registry and orthography/kana alias index (Phase 2).
-- Incremental on 009. Statements are idempotent.

CREATE TABLE IF NOT EXISTS vocab_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visibility text NOT NULL CHECK (visibility IN ('public', 'private')),
  owner_id uuid REFERENCES users(id) ON DELETE CASCADE,
  language text NOT NULL,
  lemma text NOT NULL,
  reading text NOT NULL DEFAULT '',
  pos text NOT NULL,
  homonym_id smallint NOT NULL DEFAULT 0 CHECK (homonym_id >= 0),
  canonical_key text NOT NULL,
  senses jsonb NOT NULL,
  forms jsonb,
  external_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vocab_entries_scope_owner_check CHECK (
    (visibility = 'public' AND owner_id IS NULL)
    OR (visibility = 'private' AND owner_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS vocab_entries_scope_natural_key_uidx
  ON vocab_entries (visibility, owner_id, language, lemma, reading, pos, homonym_id)
  NULLS NOT DISTINCT;

CREATE INDEX IF NOT EXISTS vocab_entries_scope_lemma_idx
  ON vocab_entries (visibility, owner_id, language, lemma);

CREATE INDEX IF NOT EXISTS vocab_entries_scope_reading_pos_idx
  ON vocab_entries (visibility, owner_id, language, reading, pos);

CREATE INDEX IF NOT EXISTS vocab_entries_external_ref_idx
  ON vocab_entries (external_ref)
  WHERE external_ref IS NOT NULL;

CREATE TABLE IF NOT EXISTS vocab_aliases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vocab_id uuid NOT NULL REFERENCES vocab_entries(id) ON DELETE CASCADE,
  visibility text NOT NULL CHECK (visibility IN ('public', 'private')),
  owner_id uuid REFERENCES users(id) ON DELETE CASCADE,
  language text NOT NULL,
  alias_text text NOT NULL,
  alias_kind text NOT NULL DEFAULT 'orthography'
    CHECK (alias_kind IN ('orthography', 'kana', 'reading', 'variant')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vocab_aliases_scope_owner_check CHECK (
    (visibility = 'public' AND owner_id IS NULL)
    OR (visibility = 'private' AND owner_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS vocab_aliases_vocab_text_uidx
  ON vocab_aliases (vocab_id, alias_text);

CREATE INDEX IF NOT EXISTS vocab_aliases_lookup_idx
  ON vocab_aliases (visibility, owner_id, language, alias_text);
