import type { FeedLatest, FeedPage, PublishedItem } from "./feed-types";
import { isLocalizedMap, type LocalizedText } from "./i18n";

export const SNAPSHOT_PAGE_SIZE = 20;
export const SHORT_CACHE = "public, max-age=30, stale-while-revalidate=300";
export const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";

/** A published row plus the routing fields that must not leak into the snapshot JSON. */
export type PublishableItem = PublishedItem & {
  ownerId: string | null;
  tagSlugs: string[];
};

export const POOL_MODES = ["recommended", "sequential", "interactive"] as const;
export type PoolMode = (typeof POOL_MODES)[number];

export function isPoolMode(value: unknown): value is PoolMode {
  return typeof value === "string" && (POOL_MODES as readonly string[]).includes(value);
}

export function normalizePoolMode(value: unknown): PoolMode {
  return isPoolMode(value) ? value : "recommended";
}

export type KnownPool = {
  visibility: "public" | "private";
  ownerId: string | null;
  slug: string;
  label: LocalizedText;
  description: LocalizedText | null;
  mode?: PoolMode;
};

export type PoolIndexTag = {
  slug: string;
  label: LocalizedText;
  description: LocalizedText | null;
  mode: PoolMode;
  count: number;
  latestPage: number;
  maxSeq: number;
  prefix: string;
};

export type PoolIndexFile = {
  visibility: "public" | "private";
  generatedAt: string;
  all: { count: number; latestPage: number; maxSeq: number; prefix: string };
  tags: PoolIndexTag[];
};

export type SnapshotFile = {
  key: string;
  body: string;
  cacheControl: string;
};

export type SnapshotTarget = {
  bucket: "media" | "private";
  files: SnapshotFile[];
};

export type SnapshotScope = { visibility: "public" | "private"; ownerId: string | null };

export function poolLabelFromRow(row: { label?: unknown; i18n?: unknown }): LocalizedText {
  const i18n = isLocalizedMap(row.i18n) ? row.i18n : null;
  if (i18n && isLocalizedMap(i18n.label)) return i18n.label as LocalizedText;
  return String(row.label ?? "");
}

export function poolDescriptionFromRow(row: { description?: unknown; i18n?: unknown }): LocalizedText | null {
  const i18n = isLocalizedMap(row.i18n) ? row.i18n : null;
  if (i18n && isLocalizedMap(i18n.description)) return i18n.description as LocalizedText;
  return typeof row.description === "string" ? row.description : null;
}

export function buildSnapshots(args: {
  items: PublishableItem[];
  pools: KnownPool[];
  ensureScopes?: SnapshotScope[];
  pageSize?: number;
  catalogVersion?: number;
  generatedAt: string;
}): SnapshotTarget[] {
  const pageSize = args.pageSize ?? SNAPSHOT_PAGE_SIZE;
  const catalogVersion = args.catalogVersion ?? 1;
  const scopes = new Map<string, SnapshotScope>();
  for (const scope of args.ensureScopes ?? []) {
    scopes.set(scopeKey(scope), scope);
  }
  for (const item of args.items) {
    const scope = scopeOfItem(item);
    scopes.set(scopeKey(scope), scope);
  }
  for (const pool of args.pools) {
    const scope = scopeOfPool(pool);
    scopes.set(scopeKey(scope), scope);
  }

  const targets: SnapshotTarget[] = [];
  for (const scope of scopes.values()) {
    const items = args.items
      .filter((item) => sameScope(scopeOfItem(item), scope))
      .sort((a, b) => a.seq - b.seq);
    const pools = args.pools.filter((pool) => sameScope(scopeOfPool(pool), scope));
    const files: SnapshotFile[] = [];
    const allPrefix = scope.visibility === "public" ? "feed/public/all" : `users/${scope.ownerId}/feed/all`;
    files.push(...pagedFiles(allPrefix, items, pageSize, catalogVersion, args.generatedAt));

    const tags: PoolIndexTag[] = [];
    for (const pool of pools) {
      const prefix =
        scope.visibility === "public"
          ? `feed/public/tags/${pool.slug}`
          : `users/${scope.ownerId}/feed/tags/${pool.slug}`;
      const tagged = items.filter((item) => item.tagSlugs.includes(pool.slug));
      files.push(...pagedFiles(prefix, tagged, pageSize, catalogVersion, args.generatedAt));
      const summary = summarize(tagged, pageSize);
      tags.push({
        slug: pool.slug,
        label: pool.label,
        description: pool.description,
        mode: normalizePoolMode(pool.mode),
        ...summary,
        prefix: `tags/${pool.slug}`,
      });
    }

    const index: PoolIndexFile = {
      visibility: scope.visibility,
      generatedAt: args.generatedAt,
      all: { ...summarize(items, pageSize), prefix: "all" },
      tags,
    };
    const indexKey = scope.visibility === "public" ? "feed/public/index.json" : `users/${scope.ownerId}/feed/index.json`;
    files.push({ key: indexKey, body: JSON.stringify(index), cacheControl: SHORT_CACHE });

    if (scope.visibility === "public") {
      files.push(...pagedFiles("feed", items, pageSize, catalogVersion, args.generatedAt));
    }

    targets.push({ bucket: scope.visibility === "private" ? "private" : "media", files });
  }
  return targets;
}

export function snapshotItem(item: PublishableItem): PublishedItem {
  return {
    id: item.id,
    seq: item.seq,
    version: item.version,
    learningMode: item.learningMode,
    question: item.question,
    notes: item.notes,
    options: item.options,
    answerId: item.answerId,
    transcript: item.transcript,
    durationMs: item.durationMs,
    audio: item.audio,
    features: item.features,
    visibility: item.visibility,
    tags: item.tagSlugs,
    templateId: item.templateId,
    templateVersion: item.templateVersion,
    data: item.data,
    ...(item.glossary ? { glossary: item.glossary } : {}),
    source: item.source,
  };
}

function pagedFiles(
  prefix: string,
  items: PublishableItem[],
  pageSize: number,
  catalogVersion: number,
  generatedAt: string,
): SnapshotFile[] {
  const published = items.map(snapshotItem);
  const pages: FeedPage[] = [];
  if (published.length === 0) pages.push({ page: 0, pageSize, items: [] });
  for (let page = 0; page * pageSize < published.length; page += 1) {
    pages.push({ page, pageSize, items: published.slice(page * pageSize, (page + 1) * pageSize) });
  }
  const sealedUntil = Math.floor(published.length / pageSize);
  const files: SnapshotFile[] = pages.map((page) => ({
    key: `${prefix}/page-${String(page.page).padStart(5, "0")}.json`,
    body: JSON.stringify(page),
    cacheControl: page.page < sealedUntil ? IMMUTABLE_CACHE : SHORT_CACHE,
  }));
  const latest: FeedLatest = {
    catalogVersion,
    pageSize,
    latestPage: Math.max(0, pages.length - 1),
    count: published.length,
    maxSeq: published.length === 0 ? 0 : published[published.length - 1].seq,
    generatedAt,
  };
  files.push({ key: `${prefix}/latest.json`, body: JSON.stringify(latest), cacheControl: SHORT_CACHE });
  return files;
}

function summarize(items: PublishableItem[], pageSize: number) {
  const count = items.length;
  const pages = count === 0 ? 1 : Math.ceil(count / pageSize);
  return {
    count,
    latestPage: pages - 1,
    maxSeq: count === 0 ? 0 : items[count - 1].seq,
  };
}

function scopeOfItem(item: PublishableItem): SnapshotScope {
  const visibility = item.visibility ?? "public";
  return { visibility, ownerId: visibility === "private" ? item.ownerId : null };
}

function scopeOfPool(pool: KnownPool): SnapshotScope {
  return { visibility: pool.visibility, ownerId: pool.visibility === "private" ? pool.ownerId : null };
}

function scopeKey(scope: SnapshotScope): string {
  return `${scope.visibility}:${scope.ownerId ?? ""}`;
}

function sameScope(left: SnapshotScope, right: SnapshotScope): boolean {
  return left.visibility === right.visibility && left.ownerId === right.ownerId;
}
