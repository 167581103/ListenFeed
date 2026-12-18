"use client";

import { useEffect, useState } from "react";
import { apiBase } from "@/lib/api-base";
import { feedAssetUrl, type FeedPool } from "@/lib/feed-source";
import { resolveLocalizedText } from "@/lib/i18n";
import type { PoolIndexFile, PoolMode } from "@/lib/pool-snapshot";
import { loadSession } from "@/lib/session-store";
import { isSmartPoolSlug, smartPoolMode } from "@/lib/smart-pools";
import { useI18n } from "./i18n-provider";

export function PoolBar({
  pool,
  refreshKey,
  catalogOpen,
  catalogProgress,
  onSelect,
  onNeedLogin,
  onOpenCatalog,
  onPoolMetaChange,
}: {
  pool: FeedPool;
  refreshKey: string;
  catalogOpen: boolean;
  catalogProgress: { current: number; total: number };
  onSelect: (pool: FeedPool) => void;
  onNeedLogin: () => void;
  onOpenCatalog: () => void;
  onPoolMetaChange: (meta: { index: PoolIndexFile | null; mode: PoolMode }) => void;
}) {
  const { locale, t } = useI18n();
  const [index, setIndex] = useState<PoolIndexFile | null>(null);
  const [indexReady, setIndexReady] = useState(false);

  useEffect(() => {
    const session = loadSession();
    let cancel = false;
    (async () => {
      try {
        const next = pool.visibility === "private" ? await loadPrivateIndex(session?.token ?? null) : await loadPublicIndex();
        if (!cancel) setIndex(next);
      } catch {
        if (!cancel) setIndex(null);
      } finally {
        if (!cancel) setIndexReady(true);
      }
    })();
    return () => {
      cancel = true;
    };
  }, [pool.visibility, refreshKey]);

  useEffect(() => {
    if (!indexReady || !index || index.visibility !== pool.visibility) return;
    if (pool.slug === "all" || isSmartPoolSlug(pool.slug)) return;
    if (!index.tags.some((tag) => tag.slug === pool.slug)) {
      onSelect({ visibility: pool.visibility, slug: "all" });
    }
  }, [index, indexReady, onSelect, pool.slug, pool.visibility]);

  useEffect(() => {
    if (!indexReady) return;
    if (index && index.visibility !== pool.visibility) return;
    const mode = isSmartPoolSlug(pool.slug)
      ? smartPoolMode(pool.slug)
      : (index?.tags.find((tag) => tag.slug === pool.slug)?.mode ?? "recommended");
    onPoolMetaChange({ index, mode });
  }, [index, indexReady, onPoolMetaChange, pool.slug, pool.visibility]);

  const chooseVisibility = (visibility: FeedPool["visibility"]) => {
    if (visibility === "private" && !loadSession()) {
      onNeedLogin();
      return;
    }
    onSelect({ visibility, slug: "all" });
  };

  const progress =
    catalogProgress.total > 0 && catalogProgress.current > 0
      ? t("pool.catalogProgress", { current: catalogProgress.current, total: catalogProgress.total })
      : "";

  return (
    <nav className="pool-bar" aria-label={t("pool.navLabel")} onPointerDown={(event) => event.stopPropagation()}>
      <div className="pool-bar-scroll">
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
            <PoolModeMark mode={tag.mode} />
            {resolveLocalizedText(tag.label, locale) || tag.slug}
          </button>
        ))}
        <span className="pool-bar-rule" aria-hidden="true" />
        <button
          type="button"
          aria-current={pool.slug === "@challenge" ? "true" : undefined}
          onClick={() => onSelect({ visibility: pool.visibility, slug: "@challenge" })}
        >
          <PoolModeMark mode="interactive" />
          {t("pool.smartChallenge")}
        </button>
        <button
          type="button"
          aria-current={pool.slug === "@ambient" ? "true" : undefined}
          onClick={() => onSelect({ visibility: pool.visibility, slug: "@ambient" })}
        >
          {t("pool.smartAmbient")}
        </button>
        <button
          type="button"
          aria-current={pool.slug === "@review" ? "true" : undefined}
          onClick={() => onSelect({ visibility: pool.visibility, slug: "@review" })}
        >
          <PoolModeMark mode="interactive" />
          {t("pool.smartReview")}
        </button>
      </div>
      <button
        type="button"
        className="pool-bar-catalog"
        aria-expanded={catalogOpen}
        aria-controls="pool-drawer"
        onClick={onOpenCatalog}
      >
        <CatalogIcon />
        <span>{t("pool.catalog")}</span>
        {progress && <span className="pool-bar-count">{progress}</span>}
      </button>
    </nav>
  );
}

function PoolModeMark({ mode }: { mode: PoolMode }) {
  if (mode === "recommended") return null;
  if (mode === "sequential") {
    return (
      <svg className="pool-mode-mark" viewBox="0 0 12 12" aria-hidden="true">
        <path d="M1.5 3.2h9M1.5 6h9M1.5 8.8h9" fill="none" stroke="currentColor" strokeWidth="1.2" />
      </svg>
    );
  }
  return (
    <svg className="pool-mode-mark" viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="6" cy="6" r="2.1" fill="currentColor" />
    </svg>
  );
}

function CatalogIcon() {
  return (
    <svg className="pool-catalog-icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 4.5h10M3 8h10M3 11.5h7" fill="none" stroke="currentColor" strokeWidth="1.2" />
    </svg>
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
