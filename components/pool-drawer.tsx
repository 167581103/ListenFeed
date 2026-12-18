"use client";

import { useEffect, useMemo, useState } from "react";
import type { PublishedItem } from "@/lib/feed-types";
import type { FeedPool } from "@/lib/feed-source";
import { resolveLocalizedText } from "@/lib/i18n";
import { loadAllLearningRecords, type CardLearningRecord } from "@/lib/learning-store";
import type { PoolIndexFile, PoolMode } from "@/lib/pool-snapshot";
import { useI18n } from "./i18n-provider";

export function PoolDrawer({
  open,
  pool,
  index,
  mode,
  items,
  activeItemId,
  autoAdvance,
  learningRevision,
  onClose,
  onToggleAutoAdvance,
  onSelectItem,
}: {
  open: boolean;
  pool: FeedPool;
  index: PoolIndexFile | null;
  mode: PoolMode;
  items: PublishedItem[];
  activeItemId: string | null;
  autoAdvance: boolean;
  learningRevision: number;
  onClose: () => void;
  onToggleAutoAdvance: () => void;
  onSelectItem: (itemId: string) => void;
}) {
  const { locale, t } = useI18n();
  const [query, setQuery] = useState("");
  const [queryOpen, setQueryOpen] = useState(open);
  if (queryOpen !== open) {
    setQueryOpen(open);
    if (!open) setQuery("");
  }
  const records = useMemo(() => {
    if (!open || learningRevision < 0) return {};
    return loadAllLearningRecords();
  }, [learningRevision, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, open]);

  const numbers = useMemo(() => new Map(items.map((item, position) => [item.id, position + 1])), [items]);
  const needle = query.trim().toLowerCase();
  const visible = needle
    ? items.filter((item) => {
        const title = itemTitle(item, locale).toLowerCase();
        const tags = (item.tags ?? []).join(" ").toLowerCase();
        return title.includes(needle) || String(item.seq).includes(needle) || tags.includes(needle);
      })
    : items;
  const showSearch = items.length >= 6;
  const poolName = poolTitle(pool, index, locale, t);
  const modeLabel = poolModeLabel(pool.slug, mode, t);

  return (
    <div className={open ? "pool-drawer-layer open" : "pool-drawer-layer"} inert={!open}>
      <button type="button" className="pool-drawer-scrim" aria-label={t("pool.close")} onClick={onClose} />
      <aside
        id="pool-drawer"
        className="pool-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={poolName}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header className="pool-drawer-top">
          <div>
            <h2 className="pool-drawer-heading">{poolName}</h2>
            <p className="pool-drawer-kicker">
              <span className="pool-mode-pill">{modeLabel}</span>
              <span>{items.length}</span>
            </p>
          </div>
          <button type="button" className="account-entry" onClick={onClose}>
            {t("pool.close")}
          </button>
        </header>
        <div className="pool-drawer-controls">
          <button type="button" className="practice-chip" aria-pressed={autoAdvance} onClick={onToggleAutoAdvance}>
            {t("pool.autoAdvance")}
          </button>
          {showSearch && (
            <input
              className="pool-drawer-search"
              value={query}
              placeholder={t("pool.searchPlaceholder")}
              aria-label={t("pool.searchPlaceholder")}
              onChange={(event) => setQuery(event.target.value)}
            />
          )}
        </div>
        <div className="pool-drawer-list">
          {visible.length === 0 && <p className="pool-drawer-empty">{needle ? t("pool.searchEmpty") : t("feed.empty")}</p>}
          {visible.map((item) => {
            const record = records[item.id];
            const current = item.id === activeItemId;
            const episode = numbers.get(item.id) ?? item.seq;
            return (
              <button
                key={item.id}
                type="button"
                className="pool-drawer-item"
                aria-current={current ? "true" : undefined}
                onClick={() => onSelectItem(item.id)}
              >
                {mode === "sequential" ? (
                  <span className="pool-episode">{String(episode).padStart(2, "0")}</span>
                ) : (
                  <span className="pool-episode">#{item.seq}</span>
                )}
                <span>
                  <span className="pool-drawer-name">{itemTitle(item, locale)}</span>
                  <span className="pool-drawer-sub">{itemMeta(item, t)}</span>
                </span>
                <Mastery record={record} />
              </button>
            );
          })}
        </div>
      </aside>
    </div>
  );
}

function Mastery({ record }: { record?: CardLearningRecord }) {
  const { t } = useI18n();
  if (!record) return <span className="pool-mastery" />;
  if (record.listeningCompleted) {
    return (
      <span className="pool-mastery done" aria-label={t("pool.mastered")}>
        ✓
      </span>
    );
  }
  if (record.hardSentences.length > 0) {
    return (
      <span className="pool-mastery hard" aria-label={t("pool.hardCount", { count: record.hardSentences.length })}>
        {record.hardSentences.length}
      </span>
    );
  }
  if (record.understoodSentences.length > 0) return <span className="pool-mastery partial" />;
  return <span className="pool-mastery" />;
}

function itemTitle(item: PublishedItem, locale: Parameters<typeof resolveLocalizedText>[1]): string {
  return resolveLocalizedText(item.data?.title, locale) || item.question;
}

function itemMeta(item: PublishedItem, t: (key: "pool.itemMeta", params: { duration: string; count: number }) => string): string {
  const duration = formatClock(item.durationMs);
  const count = item.transcript.length;
  if (count <= 0) return duration;
  return t("pool.itemMeta", { duration, count });
}

function formatClock(durationMs: number): string {
  const total = Math.max(0, Math.round(durationMs / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function poolTitle(
  pool: FeedPool,
  index: PoolIndexFile | null,
  locale: Parameters<typeof resolveLocalizedText>[1],
  t: (key: "pool.all" | "pool.smartChallenge" | "pool.smartAmbient" | "pool.smartReview") => string,
): string {
  if (pool.slug === "all") return t("pool.all");
  if (pool.slug === "@challenge") return t("pool.smartChallenge");
  if (pool.slug === "@ambient") return t("pool.smartAmbient");
  if (pool.slug === "@review") return t("pool.smartReview");
  const tag = index?.tags.find((item) => item.slug === pool.slug);
  return resolveLocalizedText(tag?.label, locale) || pool.slug;
}

function poolModeLabel(
  slug: string,
  mode: PoolMode,
  t: (key: "pool.modeAmbient" | "pool.modeSequential" | "pool.modeInteractive" | "pool.modeRecommended") => string,
): string {
  if (slug === "@ambient") return t("pool.modeAmbient");
  if (mode === "sequential") return t("pool.modeSequential");
  if (mode === "interactive") return t("pool.modeInteractive");
  return t("pool.modeRecommended");
}
