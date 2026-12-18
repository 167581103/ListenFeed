import { feedLatestKey, feedPageKey, type FeedLatest, type FeedPage } from "./feed-types";
import { apiBase } from "./api-base";
import { LocalizedError } from "./i18n";
import { isSmartPoolSlug } from "./smart-pools";

/**
 * Where the published feed snapshots live. Defaults to the public media base
 * (same R2 CDN as the audio), but can be split onto its own bucket/domain later
 * by setting NEXT_PUBLIC_FEED_BASE_URL — without any code change.
 */
const FEED_BASE = (
  process.env.NEXT_PUBLIC_FEED_BASE_URL ??
  process.env.NEXT_PUBLIC_MEDIA_BASE_URL ??
  ""
).replace(/\/$/, "");

export type FeedPool = {
  visibility: "public" | "private";
  /** "all", a tag slug, or a smart pool slug (`@challenge`, `@ambient`, `@review`). */
  slug: string;
};

function sourcePool(pool: FeedPool): FeedPool {
  if (isSmartPoolSlug(pool.slug)) return { visibility: pool.visibility, slug: "all" };
  return pool;
}

export function feedAssetUrl(key: string): string {
  return `${FEED_BASE}/${key.replace(/^\//, "")}`;
}

export async function fetchLatest(pool: FeedPool, token: string | null): Promise<FeedLatest> {
  const source = sourcePool(pool);
  if (source.visibility === "private") return fetchPrivate(source, "latest.json", token) as Promise<FeedLatest>;
  const modern = await fetchPublicOptional(`${publicPrefix(source.slug)}/latest.json`);
  if (modern) return modern as FeedLatest;
  if (source.slug === "all") {
    const legacy = await fetchPublicOptional(feedLatestKey());
    if (legacy) return legacy as FeedLatest;
  }
  throw new LocalizedError("errors.feedIndexUnavailable");
}

export async function fetchPage(pool: FeedPool, page: number, token: string | null): Promise<FeedPage> {
  const source = sourcePool(pool);
  const name = `page-${String(page).padStart(5, "0")}.json`;
  if (source.visibility === "private") return fetchPrivate(source, name, token) as Promise<FeedPage>;
  const modern = await fetchPublicOptional(`${publicPrefix(source.slug)}/${name}`);
  if (modern) return modern as FeedPage;
  if (source.slug === "all") {
    const legacy = await fetchPublicOptional(feedPageKey(page));
    if (legacy) return legacy as FeedPage;
  }
  throw new LocalizedError("errors.feedPageFailed", { page });
}

function publicPrefix(slug: string): string {
  return slug === "all" ? "feed/public/all" : `feed/public/tags/${slug}`;
}

async function fetchPublicOptional(key: string): Promise<unknown | null> {
  const res = await fetch(feedAssetUrl(key), { cache: "default" });
  if (res.status === 404) return null;
  if (!res.ok) throw new LocalizedError("errors.feedAssetFailed", { key, status: res.status });
  return res.json();
}

async function fetchPrivate(pool: FeedPool, file: string, token: string | null): Promise<unknown> {
  const base = apiBase();
  if (!base) throw new LocalizedError("errors.apiNotConfigured");
  if (!token) throw new LocalizedError("errors.privateLoginRequired");
  const prefix = pool.slug === "all" ? "all" : `tags/${pool.slug}`;
  const res = await fetch(`${base}/private/feed/${prefix}/${file}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (res.status === 401) throw new LocalizedError("errors.privateLoginRequired");
  if (!res.ok) throw new LocalizedError("errors.privateLoadFailed", { status: res.status });
  return res.json();
}
