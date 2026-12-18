"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FeedLatest, PublishedItem } from "./feed-types";
import { fetchLatest, fetchPage, type FeedPool } from "./feed-source";
import { orderSequentialPool, pickNext, pickNextInteractive, sequentialStartIndex, type SeenMap } from "./feed-select";
import { LocalizedError } from "./i18n";
import { loadAllLearningRecords, loadPoolCursor, savePoolCursor } from "./learning-store";
import type { PoolMode } from "./pool-snapshot";
import { poolKey } from "./pool-selection";
import { loadSeen, markSeen } from "./seen-store";
import { loadSession } from "./session-store";
import { filterSmartPoolItems, isSmartPoolSlug } from "./smart-pools";

export type FeedEntry = {
  key: string;
  item: PublishedItem;
  cycle: boolean;
};

export type FeedScrollTarget = {
  index: number;
  nonce: number;
};

const BUFFER_AHEAD = 5;
const AVOID_RECENT = 3;
const POLL_MS = 30_000;

function compareItems(a: PublishedItem, b: PublishedItem): number {
  return a.seq - b.seq || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function useFeed({
  pool,
  mode,
  learningRevision = 0,
}: {
  pool: FeedPool;
  mode: PoolMode;
  learningRevision?: number;
}) {
  const [entries, setEntries] = useState<FeedEntry[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [loadedItems, setLoadedItems] = useState<PublishedItem[]>([]);
  const [initialScrollIndex, setInitialScrollIndex] = useState(0);
  const [scrollTarget, setScrollTarget] = useState<FeedScrollTarget | null>(null);

  const allItemsRef = useRef<PublishedItem[]>([]);
  const allIdsRef = useRef<Set<string>>(new Set());
  const poolRef = useRef<PublishedItem[]>([]);
  const seenRef = useRef<SeenMap>({});
  const latestRef = useRef<FeedLatest | null>(null);
  const nextPageRef = useRef(0);
  const positionRef = useRef(0);
  const upcomingRef = useRef<Set<string>>(new Set());
  const recentRef = useRef<string[]>([]);
  const busyRef = useRef(false);
  const entriesLenRef = useRef(0);
  const entriesRef = useRef<FeedEntry[]>([]);
  const activeKeyRef = useRef<string | null>(null);
  const modeRef = useRef(mode);
  const readyRef = useRef(false);
  const jumpNonceRef = useRef(0);

  const catalogItems = useMemo(() => {
    const records = learningRevision >= 0 ? loadAllLearningRecords() : {};
    const smart = isSmartPoolSlug(pool.slug) ? pool.slug : null;
    const working = smart ? filterSmartPoolItems(smart, loadedItems, records) : loadedItems;
    return [...working].sort(compareItems);
  }, [learningRevision, loadedItems, pool.slug]);

  const syncWorkingPool = useCallback(() => {
    const smart = isSmartPoolSlug(pool.slug) ? pool.slug : null;
    poolRef.current = smart ? filterSmartPoolItems(smart, allItemsRef.current, loadAllLearningRecords()) : allItemsRef.current;
    setLoadedItems([...allItemsRef.current]);
  }, [pool.slug]);

  const addItemsToPool = useCallback(
    (items: PublishedItem[]) => {
      let changed = false;
      for (const item of items) {
        if (!allIdsRef.current.has(item.id)) {
          allIdsRef.current.add(item.id);
          allItemsRef.current.push(item);
          changed = true;
        }
      }
      if (changed) syncWorkingPool();
    },
    [syncWorkingPool],
  );

  const loadNextPage = useCallback(async (): Promise<boolean> => {
    const latest = latestRef.current;
    if (!latest || nextPageRef.current > latest.latestPage) return false;
    const page = await fetchPage(pool, nextPageRef.current, loadSession()?.token ?? null);
    nextPageRef.current += 1;
    addItemsToPool(page.items);
    return true;
  }, [addItemsToPool, pool]);

  const refreshLatest = useCallback(async () => {
    try {
      latestRef.current = await fetchLatest(pool, loadSession()?.token ?? null);
    } catch {
      // Keep serving whatever is already loaded if the pointer is unreachable.
    }
  }, [pool]);

  const appendOne = useCallback((): "added" | "need-more" | "none" => {
    const latest = latestRef.current;
    const morePages = !!latest && nextPageRef.current <= latest.latestPage;
    const records = loadAllLearningRecords();
    const res =
      modeRef.current === "interactive"
        ? pickNextInteractive(poolRef.current, records, seenRef.current, upcomingRef.current, recentRef.current, morePages, {
            avoidRecent: AVOID_RECENT,
          })
        : pickNext(poolRef.current, seenRef.current, upcomingRef.current, recentRef.current, morePages, {
            avoidRecent: AVOID_RECENT,
          });
    if (res.kind === "item") {
      const pos = positionRef.current++;
      const key = `${res.item.id}:${pos}`;
      upcomingRef.current.add(res.item.id);
      const entry: FeedEntry = { key, item: res.item, cycle: res.cycle };
      setEntries((current) => {
        const next = [...current, entry];
        entriesRef.current = next;
        return next;
      });
      if (pos === 0) {
        activeKeyRef.current = key;
        setActiveKey(key);
        seenRef.current = markSeen(seenRef.current, res.item.id);
        recentRef.current = [...recentRef.current, res.item.id].slice(-20);
      }
      return "added";
    }
    return res.kind === "need-more" ? "need-more" : "none";
  }, []);

  const ensureBuffer = useCallback(
    async (activeIndex: number) => {
      if (busyRef.current || modeRef.current === "sequential") return;
      busyRef.current = true;
      try {
        let guard = 0;
        let len = entriesLenRef.current;
        while (guard++ < 50) {
          if (len - 1 - activeIndex >= BUFFER_AHEAD) break;
          const outcome = appendOne();
          if (outcome === "added") {
            len += 1;
            entriesLenRef.current = len;
            continue;
          }
          if (outcome === "need-more") {
            const loaded = await loadNextPage();
            if (!loaded) break;
            continue;
          }
          await refreshLatest();
          const latest = latestRef.current;
          if (latest && nextPageRef.current <= latest.latestPage) {
            await loadNextPage();
            continue;
          }
          break;
        }
      } finally {
        busyRef.current = false;
      }
    },
    [appendOne, loadNextPage, refreshLatest],
  );

  useEffect(() => {
    entriesRef.current = entries;
    entriesLenRef.current = entries.length;
  }, [entries]);

  useEffect(() => {
    modeRef.current = mode;
    activeKeyRef.current = activeKey;
    readyRef.current = ready;
  }, [activeKey, mode, ready]);

  useEffect(() => {
    let cancelled = false;
    allItemsRef.current = [];
    allIdsRef.current = new Set();
    poolRef.current = [];
    nextPageRef.current = 0;
    positionRef.current = 0;
    upcomingRef.current = new Set();
    recentRef.current = [];
    entriesLenRef.current = 0;
    entriesRef.current = [];
    latestRef.current = null;

    (async () => {
      try {
        seenRef.current = loadSeen();
        await refreshLatest();
        if (cancelled) return;
        if (!latestRef.current) throw new LocalizedError("errors.feedIndexUnavailable");
        const loadAll = modeRef.current === "sequential" || isSmartPoolSlug(pool.slug);
        if (loadAll) {
          while (!cancelled && (await loadNextPage())) {
            // Pool pages are short. Sequential and smart pools need the whole catalog.
          }
        } else {
          await loadNextPage();
        }
        if (cancelled) return;
        if (modeRef.current === "sequential") {
          const ordered = orderSequentialPool(poolRef.current);
          const start = sequentialStartIndex(ordered, loadPoolCursor(poolKey(pool)));
          const nextEntries = ordered.map((item, pos) => ({
            key: `${item.id}:${pos}`,
            item,
            cycle: false,
          }));
          positionRef.current = nextEntries.length;
          entriesRef.current = nextEntries;
          entriesLenRef.current = nextEntries.length;
          const active = nextEntries[start] ?? null;
          setEntries(nextEntries);
          setInitialScrollIndex(start);
          if (active) {
            activeKeyRef.current = active.key;
            setActiveKey(active.key);
            seenRef.current = markSeen(seenRef.current, active.item.id);
            recentRef.current = [active.item.id];
            savePoolCursor(poolKey(pool), active.item.id);
          }
          setReady(true);
          return;
        }
        await ensureBuffer(-1);
        if (cancelled) return;
        syncWorkingPool();
        setReady(true);
      } catch (err) {
        if (!cancelled) setError(err);
      }
    })();

    return () => {
      cancelled = true;
    };
    // Restart when the pool or its playback mode changes. FeedScroller also remounts on that key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, pool]);

  useEffect(() => {
    const records = learningRevision >= 0 ? loadAllLearningRecords() : {};
    const smart = isSmartPoolSlug(pool.slug) ? pool.slug : null;
    poolRef.current = smart ? filterSmartPoolItems(smart, allItemsRef.current, records) : allItemsRef.current;
  }, [learningRevision, pool.slug]);

  useEffect(() => {
    const id = window.setInterval(() => {
      void (async () => {
        await refreshLatest();
        if (!readyRef.current) return;
        if (modeRef.current !== "sequential" && !isSmartPoolSlug(pool.slug)) return;
        if (busyRef.current) return;
        busyRef.current = true;
        let added = false;
        try {
          while (latestRef.current && nextPageRef.current <= latestRef.current.latestPage) {
            const loaded = await loadNextPage();
            if (!loaded) break;
            added = true;
          }
        } finally {
          busyRef.current = false;
        }
        if (!added || modeRef.current !== "sequential") return;
        setEntries((current) => {
          const have = new Set(current.map((entry) => entry.item.id));
          const missing = orderSequentialPool(poolRef.current).filter((item) => !have.has(item.id));
          if (missing.length === 0) return current;
          const extra = missing.map((item) => {
            const pos = positionRef.current++;
            return { key: `${item.id}:${pos}`, item, cycle: false };
          });
          const merged = [...current, ...extra].sort((a, b) => compareItems(a.item, b.item));
          entriesRef.current = merged;
          return merged;
        });
      })();
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [loadNextPage, pool.slug, refreshLatest]);

  const registerActive = useCallback(
    (key: string) => {
      activeKeyRef.current = key;
      setActiveKey(key);
      const index = entries.findIndex((entry) => entry.key === key);
      if (index < 0) return;
      const item = entries[index].item;
      seenRef.current = markSeen(seenRef.current, item.id);
      upcomingRef.current.delete(item.id);
      recentRef.current = [...recentRef.current, item.id].slice(-20);
      if (modeRef.current === "sequential") {
        savePoolCursor(poolKey(pool), item.id);
        return;
      }
      void ensureBuffer(index);
    },
    [entries, ensureBuffer, pool],
  );

  const jumpToItem = useCallback(
    (itemId: string) => {
      if (!itemId) return;
      const current = entriesRef.current;
      if (modeRef.current === "sequential") {
        const index = current.findIndex((entry) => entry.item.id === itemId);
        if (index < 0) return;
        const entry = current[index];
        activeKeyRef.current = entry.key;
        setActiveKey(entry.key);
        seenRef.current = markSeen(seenRef.current, itemId);
        recentRef.current = [...recentRef.current, itemId].slice(-20);
        savePoolCursor(poolKey(pool), itemId);
        setScrollTarget({ index, nonce: ++jumpNonceRef.current });
        return;
      }

      const activeIndex = current.findIndex((entry) => entry.key === activeKeyRef.current);
      const existingIndex = current.findIndex((entry) => entry.item.id === itemId);
      if (existingIndex >= 0 && current[existingIndex].key === activeKeyRef.current) {
        setScrollTarget({ index: existingIndex, nonce: ++jumpNonceRef.current });
        return;
      }

      let nextEntries: FeedEntry[];
      let index: number;
      if (existingIndex >= 0) {
        const entry = current[existingIndex];
        const without = current.filter((_, position) => position !== existingIndex);
        const adjustedActive = activeIndex < 0 ? -1 : existingIndex < activeIndex ? activeIndex - 1 : activeIndex;
        const at = adjustedActive < 0 ? without.length : adjustedActive + 1;
        nextEntries = [...without.slice(0, at), entry, ...without.slice(at)];
        index = at;
        activeKeyRef.current = entry.key;
        setActiveKey(entry.key);
      } else {
        const item = poolRef.current.find((entry) => entry.id === itemId) ?? allItemsRef.current.find((entry) => entry.id === itemId);
        if (!item) return;
        const pos = positionRef.current++;
        const key = `${item.id}:${pos}`;
        const entry: FeedEntry = { key, item, cycle: Boolean(seenRef.current[item.id]) };
        const at = activeIndex < 0 ? current.length : activeIndex + 1;
        nextEntries = [...current.slice(0, at), entry, ...current.slice(at)];
        index = at;
        upcomingRef.current.add(item.id);
        seenRef.current = markSeen(seenRef.current, item.id);
        recentRef.current = [...recentRef.current, item.id].slice(-20);
        activeKeyRef.current = key;
        setActiveKey(key);
      }
      entriesRef.current = nextEntries;
      entriesLenRef.current = nextEntries.length;
      setEntries(nextEntries);
      setScrollTarget({ index, nonce: ++jumpNonceRef.current });
      void ensureBuffer(index);
    },
    [ensureBuffer, pool],
  );

  return {
    entries,
    activeKey,
    ready,
    error,
    registerActive,
    catalogItems,
    jumpToItem,
    initialScrollIndex,
    scrollTarget,
  };
}
