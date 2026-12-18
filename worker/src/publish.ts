import { FEED_ITEM_SELECT, toPublishableItem } from "../../lib/published-item";
import {
  buildSnapshots,
  normalizePoolMode,
  poolDescriptionFromRow,
  poolLabelFromRow,
  type KnownPool,
} from "../../lib/pool-snapshot";
import { rows, type Sql } from "./db";

export type RebuiltPool = { prefix: string; count: number; maxSeq: number };

export async function rebuildScope(
  env: Env,
  sql: Sql,
  scope: { visibility: "public" | "private"; ownerId: string | null },
): Promise<RebuiltPool[]> {
  const itemRows = await rows(
    sql,
    `${FEED_ITEM_SELECT}
      WHERE fi.status = 'published'
        AND fi.published_seq IS NOT NULL
        AND fi.visibility = $1
        AND fi.owner_id IS NOT DISTINCT FROM $2::uuid
      ORDER BY fi.published_seq ASC`,
    [scope.visibility, scope.ownerId],
  );
  const poolRows = await rows(
    sql,
    `SELECT visibility, owner_id, slug, label, description, i18n, mode
       FROM pools
      WHERE visibility = $1 AND owner_id IS NOT DISTINCT FROM $2::uuid
      ORDER BY slug`,
    [scope.visibility, scope.ownerId],
  );
  const pools: KnownPool[] = poolRows.map((row) => ({
    visibility: row.visibility === "private" ? "private" : "public",
    ownerId: typeof row.owner_id === "string" ? row.owner_id : null,
    slug: String(row.slug),
    label: poolLabelFromRow(row),
    description: poolDescriptionFromRow(row),
    mode: normalizePoolMode(row.mode),
  }));
  const generatedAt = new Date().toISOString();
  const targets = buildSnapshots({
    items: itemRows.map((row) => toPublishableItem(row)),
    pools,
    ensureScopes: [scope],
    generatedAt,
  });
  const rebuilt: RebuiltPool[] = [];
  for (const target of targets) {
    const bucket = target.bucket === "private" ? env.PRIVATE : env.MEDIA;
    let itemCount = 0;
    let maxSeq = 0;
    let pageCount = 0;
    for (const file of target.files) {
      await bucket.put(file.key, file.body, {
        httpMetadata: { contentType: "application/json; charset=utf-8", cacheControl: file.cacheControl },
      });
      if (file.key.includes("/page-")) pageCount += 1;
      if (file.key.endsWith("/latest.json")) {
        const body = JSON.parse(file.body) as { count: number; maxSeq: number };
        const prefix = file.key.slice(0, -"/latest.json".length);
        rebuilt.push({ prefix, count: body.count, maxSeq: body.maxSeq });
        if (prefix.endsWith("/all") || prefix === "feed") {
          itemCount = body.count;
          maxSeq = body.maxSeq;
        }
      }
    }
    await sql.query(
      `INSERT INTO publish_snapshots
         (catalog_version, page_count, item_count, max_seq, storage_prefix, visibility, owner_id, pool_slug)
       VALUES (1, $1, $2, $3, $4, $5, $6, NULL)`,
      [
        pageCount,
        itemCount,
        maxSeq,
        scope.visibility === "private" ? `users/${scope.ownerId}/feed` : "feed/public",
        scope.visibility,
        scope.ownerId,
      ],
    );
  }
  return rebuilt;
}

export async function deletePoolSnapshots(
  env: Env,
  scope: { visibility: "public" | "private"; ownerId: string | null },
  slug: string,
): Promise<void> {
  const bucket = scope.visibility === "private" ? env.PRIVATE : env.MEDIA;
  const prefix =
    scope.visibility === "private"
      ? `users/${scope.ownerId}/feed/tags/${slug}/`
      : `feed/public/tags/${slug}/`;
  let cursor: string | undefined;
  do {
    const listed = await bucket.list({ prefix, cursor });
    const keys = listed.objects.map((object) => object.key);
    if (keys.length > 0) await bucket.delete(keys);
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
}

export function shortPrefix(prefix: string): string | null {
  if (prefix === "feed") return null;
  if (prefix.endsWith("/all")) return "all";
  const tag = prefix.match(/\/tags\/([^/]+)$/);
  return tag ? `tags/${tag[1]}` : null;
}

export function relativePools(rebuilt: RebuiltPool[], tags: string[]): string[] {
  const shorts = new Set(rebuilt.map((entry) => shortPrefix(entry.prefix)).filter((prefix): prefix is string => prefix != null));
  return ["all", ...tags.map((tag) => `tags/${tag}`)].filter((name) => shorts.has(name));
}
