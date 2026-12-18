import type { FeedPool } from "./feed-source";
import { loadSession } from "./session-store";
import { isSmartPoolSlug } from "./smart-pools";

const KEY = "listenfeed.pool";

export function loadPool(): FeedPool {
  const fallback: FeedPool = { visibility: "public", slug: "all" };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as FeedPool;
    if (parsed.visibility !== "public" && parsed.visibility !== "private") return fallback;
    if (!isAcceptedPoolSlug(parsed.slug)) return fallback;
    if (parsed.visibility === "private" && !loadSession()) return fallback;
    return parsed;
  } catch {
    return fallback;
  }
}

export function savePool(pool: FeedPool): void {
  localStorage.setItem(KEY, JSON.stringify(pool));
}

export function poolKey(pool: FeedPool): string {
  return `${pool.visibility}:${pool.slug}`;
}

function isAcceptedPoolSlug(slug: unknown): slug is string {
  if (typeof slug !== "string" || slug === "") return false;
  if (slug === "all" || isSmartPoolSlug(slug)) return true;
  return !slug.startsWith("@");
}
