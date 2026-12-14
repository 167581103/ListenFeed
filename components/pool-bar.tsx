"use client";

import { useEffect, useState } from "react";
import { apiBase } from "@/lib/api-base";
import { feedAssetUrl, type FeedPool } from "@/lib/feed-source";
import { resolveLocalizedText } from "@/lib/i18n";
import type { PoolIndexFile } from "@/lib/pool-snapshot";
import { loadSession } from "@/lib/session-store";
import { useI18n } from "./i18n-provider";

export function PoolBar({
  pool,
  refreshKey,
  onSelect,
  onNeedLogin,
}: {
  pool: FeedPool;
  refreshKey: string;
  onSelect: (pool: FeedPool) => void;
  onNeedLogin: () => void;
}) {
  const { locale, t } = useI18n();
  const [index, setIndex] = useState<PoolIndexFile | null>(null);

  useEffect(() => {
    const session = loadSession();
    let cancel = false;
    (async () => {
      try {
        const next =
          pool.visibility === "private"
            ? await loadPrivateIndex(session?.token ?? null)
            : await loadPublicIndex();
        if (!cancel) setIndex(next);
      } catch {
        if (!cancel) setIndex(null);
      }
    })();
    return () => {
      cancel = true;
    };
  }, [pool.visibility, refreshKey]);

  useEffect(() => {
    if (!index || index.visibility !== pool.visibility || pool.slug === "all") return;
    if (!index.tags.some((tag) => tag.slug === pool.slug)) {
      onSelect({ visibility: pool.visibility, slug: "all" });
    }
  }, [index, onSelect, pool.slug, pool.visibility]);

  const chooseVisibility = (visibility: FeedPool["visibility"]) => {
    if (visibility === "private" && !loadSession()) {
      onNeedLogin();
      return;
    }
    onSelect({ visibility, slug: "all" });
  };

  return (
    <nav className="pool-bar" aria-label={t("pool.navLabel")} onPointerDown={(event) => event.stopPropagation()}>
      <button type="button" aria-pressed={pool.visibility === "public"} onClick={() => chooseVisibility("public")}>
        {t("pool.public")}
      </button>
      <button type="button" aria-pressed={pool.visibility === "private"} onClick={() => chooseVisibility("private")}>
        {t("pool.private")}
      </button>
      <span className="pool-bar-rule" aria-hidden="true" />
      <button
        type="button"
        aria-current={pool.slug === "all" ? "true" : undefined}
        onClick={() => onSelect({ visibility: pool.visibility, slug: "all" })}
      >
        {t("pool.all")}
      </button>
      {(index?.tags ?? []).map((tag) => (
        <button
          type="button"
          key={tag.slug}
          aria-current={pool.slug === tag.slug ? "true" : undefined}
          onClick={() => onSelect({ visibility: pool.visibility, slug: tag.slug })}
        >
          {resolveLocalizedText(tag.label, locale) || tag.slug}
        </button>
      ))}
    </nav>
  );
}

async function loadPublicIndex(): Promise<PoolIndexFile | null> {
  const res = await fetch(feedAssetUrl("feed/public/index.json"), { cache: "no-store" });
  if (!res.ok) return null;
  return (await res.json()) as PoolIndexFile;
}

async function loadPrivateIndex(token: string | null): Promise<PoolIndexFile | null> {
  if (!token) return null;
  const res = await fetch(`${apiBase()}/private/feed/index.json`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!res.ok) return null;
  return (await res.json()) as PoolIndexFile;
}
