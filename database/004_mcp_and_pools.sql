-- Accounts, MCP tokens, and public/private snapshot pools.
-- Incremental on 001–003. Statements are idempotent.
--
-- An account owns its private pools and audio. Password login is the first
-- credential; password_hash stays nullable so a later OAuth or passkey user
-- can exist without a password. Sessions are bearer tokens (hashed at rest)
-- because the static site and the Worker are on different sites.

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE,
  display_name text NOT NULL,
  password_hash text,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id);

CREATE TABLE IF NOT EXISTS api_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  scopes text[] NOT NULL DEFAULT ARRAY['private:read', 'private:write'],
  last_used_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS pools (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visibility text NOT NULL CHECK (visibility IN ('public', 'private')),
  owner_id uuid REFERENCES users(id) ON DELETE CASCADE,
  slug text NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,47}$'),
  label text NOT NULL,
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((visibility = 'public' AND owner_id IS NULL) OR (visibility = 'private' AND owner_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS pools_public_slug_key
  ON pools (slug) WHERE visibility = 'public';
CREATE UNIQUE INDEX IF NOT EXISTS pools_private_owner_slug_key
  ON pools (owner_id, slug) WHERE visibility = 'private';

ALTER TABLE feed_items
  ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'public',
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS template_id text,
  ADD COLUMN IF NOT EXISTS template_version integer,
  ADD COLUMN IF NOT EXISTS card_data jsonb,
  ADD COLUMN IF NOT EXISTS source_kind text DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS source_meta jsonb;

ALTER TABLE feed_items DROP CONSTRAINT IF EXISTS feed_items_visibility_check;
ALTER TABLE feed_items
  ADD CONSTRAINT feed_items_visibility_check
  CHECK (visibility IN ('public', 'private'));

ALTER TABLE feed_items DROP CONSTRAINT IF EXISTS feed_items_visibility_owner_check;
ALTER TABLE feed_items
  ADD CONSTRAINT feed_items_visibility_owner_check
  CHECK ((visibility = 'public' AND owner_id IS NULL) OR (visibility = 'private' AND owner_id IS NOT NULL));

DROP INDEX IF EXISTS feed_items_external_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS feed_items_public_external_id_key
  ON feed_items (external_id) WHERE visibility = 'public' AND external_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS feed_items_private_external_id_key
  ON feed_items (owner_id, external_id) WHERE visibility = 'private' AND external_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS feed_item_pools (
  feed_item_id uuid NOT NULL REFERENCES feed_items(id) ON DELETE CASCADE,
  pool_id uuid NOT NULL REFERENCES pools(id) ON DELETE CASCADE,
  PRIMARY KEY (feed_item_id, pool_id)
);
CREATE INDEX IF NOT EXISTS feed_item_pools_pool_idx ON feed_item_pools (pool_id);

ALTER TABLE audio_assets
  ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'public',
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS upload_status text NOT NULL DEFAULT 'ready';

ALTER TABLE audio_assets DROP CONSTRAINT IF EXISTS audio_assets_visibility_check;
ALTER TABLE audio_assets
  ADD CONSTRAINT audio_assets_visibility_check
  CHECK (visibility IN ('public', 'private'));

ALTER TABLE audio_assets DROP CONSTRAINT IF EXISTS audio_assets_upload_status_check;
ALTER TABLE audio_assets
  ADD CONSTRAINT audio_assets_upload_status_check
  CHECK (upload_status IN ('pending', 'ready'));

ALTER TABLE audio_assets DROP CONSTRAINT IF EXISTS audio_assets_visibility_owner_check;
ALTER TABLE audio_assets
  ADD CONSTRAINT audio_assets_visibility_owner_check
  CHECK ((visibility = 'public' AND owner_id IS NULL) OR (visibility = 'private' AND owner_id IS NOT NULL));

ALTER TABLE audio_assets DROP CONSTRAINT IF EXISTS audio_assets_content_hash_key;
CREATE UNIQUE INDEX IF NOT EXISTS audio_assets_public_hash_key
  ON audio_assets (content_hash) WHERE visibility = 'public';
CREATE UNIQUE INDEX IF NOT EXISTS audio_assets_private_hash_key
  ON audio_assets (owner_id, content_hash) WHERE visibility = 'private';

ALTER TABLE publish_snapshots
  ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'public',
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS pool_slug text;
