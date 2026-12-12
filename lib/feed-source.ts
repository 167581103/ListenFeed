import { feedLatestKey, feedPageKey, type FeedLatest, type FeedPage } from "./feed-types";
import { apiBase } from "./api-base";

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
  /** "all" or a tag slug. */
  slug: string;
};

export function feedAssetUrl(key: string): string {
  return `${FEED_BASE}/${key.replace(/^\//, "")}`;
}

export async function fetchLatest(pool: FeedPool, token: string | null): Promise<FeedLatest> {
  if (pool.visibility === "private") return fetchPrivate(pool, "latest.json", token) as Promise<FeedLatest>;
  const modern = await fetchPublicOptional(`${publicPrefix(pool.slug)}/latest.json`);
  if (modern) return modern as FeedLatest;
  if (pool.slug === "all") {
    const legacy = await fetchPublicOptional(feedLatestKey());
    if (legacy) return legacy as FeedLatest;
  }
  throw new Error("Feed index unavailable");
}

export async function fetchPage(pool: FeedPool, page: number, token: string | null): Promise<FeedPage> {
  const name = `page-${String(page).padStart(5, "0")}.json`;
  if (pool.visibility === "private") return fetchPrivate(pool, name, token) as Promise<FeedPage>;
  const modern = await fetchPublicOptional(`${publicPrefix(pool.slug)}/${name}`);
  if (modern) return modern as FeedPage;
  if (pool.slug === "all") {
    const legacy = await fetchPublicOptional(feedPageKey(page));
    if (legacy) return legacy as FeedPage;
  }
  throw new Error(`Failed to load feed page ${page}`);
}

function publicPrefix(slug: string): string {
  return slug === "all" ? "feed/public/all" : `feed/public/tags/${slug}`;
}

async function fetchPublicOptional(key: string): Promise<unknown | null> {
  const res = await fetch(feedAssetUrl(key), { cache: "default" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Failed to load ${key} (${res.status})`);
  return res.json();
}

async function fetchPrivate(pool: FeedPool, file: string, token: string | null): Promise<unknown> {
  const base = apiBase();
  if (!base) throw new Error("账号服务还没有配置");
  if (!token) throw new Error("登录后才能看私人池");
  const prefix = pool.slug === "all" ? "all" : `tags/${pool.slug}`;
  const res = await fetch(`${base}/private/feed/${prefix}/${file}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (res.status === 401) throw new Error("登录后才能看私人池");
  if (!res.ok) throw new Error(`私人池加载失败 (${res.status})`);
  return res.json();
}
