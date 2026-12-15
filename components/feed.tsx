"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { preferredAudioTrack } from "@/lib/audio-preload";
import type { FeedPool } from "@/lib/feed-source";
import { resolveLocalizedText } from "@/lib/i18n";
import { loadAutoAdvance, saveAutoAdvance } from "@/lib/learning-store";
import { mediaUrl } from "@/lib/media";
import { loadPool, poolKey, savePool } from "@/lib/pool-selection";
import type { PoolIndexFile, PoolMode } from "@/lib/pool-snapshot";
import {
  hasActiveTextSelection,
  shouldIgnoreSwipeGesture,
  shouldLockVerticalScroll,
  swipeTarget,
  type ShellPanel,
  type SwipeAxis,
} from "@/lib/shell-swipe";
import { isSmartPoolSlug, smartPoolDefaultAutoAdvance, smartPoolMode } from "@/lib/smart-pools";
import { useFeed } from "@/lib/use-feed";
import { useFeedAudio } from "@/lib/use-feed-audio";
import { AccountSheet } from "./account-sheet";
import { FeedSurface } from "./feed-surface";
import { useI18n } from "./i18n-provider";
import { PoolBar } from "./pool-bar";
import { PoolDrawer } from "./pool-drawer";

const SNAP_TOLERANCE = 0.1;
const AXIS_PX = 8;
const ADVANCE_PAUSE_MS = 650;

type ListeningApi = {
  enter: () => void;
  leave: () => void;
};

type CatalogProgress = { current: number; total: number };

export function Feed() {
  const { t } = useI18n();
  const [pool, setPool] = useState<FeedPool>(() => loadPool());
  const [poolMode, setPoolMode] = useState<PoolMode>(() => {
    const initial = loadPool();
    return isSmartPoolSlug(initial.slug) ? smartPoolMode(initial.slug) : "recommended";
  });
  const [poolIndex, setPoolIndex] = useState<PoolIndexFile | null>(null);
  const [metaReady, setMetaReady] = useState(() => {
    const initial = loadPool();
    return initial.slug === "all" || isSmartPoolSlug(initial.slug);
  });
  const [panel, setPanel] = useState<ShellPanel>("main");
  const [textSelected, setTextSelected] = useState(false);
  const [wordLookupOpen, setWordLookupOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [autoAdvance, setAutoAdvance] = useState(() => loadAutoAdvance());
  const [learningRevision, setLearningRevision] = useState(0);
  const [catalogProgress, setCatalogProgress] = useState<CatalogProgress>({ current: 0, total: 0 });
  const gestureRef = useRef<{ x: number; y: number; axis: SwipeAxis; id: number } | null>(null);
  const listeningApi = useRef<ListeningApi | null>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const activePoolMode: PoolMode = isSmartPoolSlug(pool.slug) ? smartPoolMode(pool.slug) : poolMode;

  const cancelGesture = useCallback(() => {
    gestureRef.current = null;
    scrollerRef.current?.classList.remove("gesture-lock");
  }, []);

  useEffect(() => {
    if (drawerOpen) cancelGesture();
  }, [cancelGesture, drawerOpen]);

  useEffect(() => {
    const syncSelection = () => {
      const selected = hasActiveTextSelection();
      setTextSelected(selected);
      if (selected) cancelGesture();
    };
    document.addEventListener("selectionchange", syncSelection);
    return () => document.removeEventListener("selectionchange", syncSelection);
  }, [cancelGesture]);

  const onListeningApi = useCallback((api: ListeningApi | null) => {
    listeningApi.current = api;
  }, []);

  const onLearningChange = useCallback(() => {
    setLearningRevision((value) => value + 1);
  }, []);

  const onCatalogStats = useCallback((stats: CatalogProgress) => {
    setCatalogProgress((prev) => (prev.current === stats.current && prev.total === stats.total ? prev : stats));
  }, []);

  const onPoolMetaChange = useCallback((meta: { index: PoolIndexFile | null; mode: PoolMode }) => {
    setPoolIndex(meta.index);
    setPoolMode((current) => (current === meta.mode ? current : meta.mode));
    setMetaReady(true);
  }, []);

  const openListening = useCallback(() => {
    listeningApi.current?.enter();
    setPanel("listening");
  }, []);

  const choosePool = (next: FeedPool) => {
    savePool(next);
    setPool(next);
    setPanel("main");
    setWordLookupOpen(false);
    setDrawerOpen(false);
    setCatalogProgress({ current: 0, total: 0 });
    if (isSmartPoolSlug(next.slug)) {
      setPoolMode(smartPoolMode(next.slug));
      setMetaReady(true);
      if (smartPoolDefaultAutoAdvance(next.slug)) {
        setAutoAdvance(true);
        saveAutoAdvance(true);
      }
      return;
    }
    setMetaReady(next.slug === "all");
    if (next.slug === "all") setPoolMode("recommended");
  };

  const toggleAutoAdvance = () => {
    setAutoAdvance((current) => {
      const next = !current;
      saveAutoAdvance(next);
      return next;
    });
  };

  const blocked = () => shouldIgnoreSwipeGesture(textSelected || hasActiveTextSelection(), wordLookupOpen, drawerOpen);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if (blocked()) {
      cancelGesture();
      return;
    }
    gestureRef.current = { x: event.clientX, y: event.clientY, axis: "none", id: event.pointerId };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    if (blocked()) {
      cancelGesture();
      return;
    }
    if (gesture.axis !== "none") return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (Math.hypot(dx, dy) < AXIS_PX) return;
    gesture.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
    if (gesture.axis === "x") scrollerRef.current?.classList.add("gesture-lock");
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    cancelGesture();
    if (event.type === "pointercancel" || !gesture || gesture.id !== event.pointerId) return;
    if (blocked()) return;
    const dx = event.clientX - gesture.x;
    const target = swipeTarget(dx, gesture.axis, panel);
    if (target === "account") setPanel("account");
    if (target === "listening") openListening();
    if (target === "close") {
      if (panel === "listening") listeningApi.current?.leave();
      setPanel("main");
    }
  };

  return (
    <div
      className="app-frame"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <PoolBar
        pool={pool}
        refreshKey={panel}
        catalogOpen={drawerOpen}
        catalogProgress={catalogProgress}
        onSelect={choosePool}
        onNeedLogin={() => setPanel("account")}
        onOpenCatalog={() => setDrawerOpen(true)}
        onPoolMetaChange={onPoolMetaChange}
      />
      <AccountSheet open={panel === "account"} pool={pool} onClose={() => setPanel("main")} onSelectPool={choosePool} />
      {metaReady ? (
        <FeedScroller
          key={`${poolKey(pool)}:${activePoolMode}`}
          pool={pool}
          poolIndex={poolIndex}
          poolMode={activePoolMode}
          panel={panel}
          textSelected={textSelected}
          wordLookupOpen={wordLookupOpen}
          drawerOpen={drawerOpen}
          autoAdvance={autoAdvance}
          learningRevision={learningRevision}
          setPanel={setPanel}
          scrollerRef={scrollerRef}
          onListeningApi={onListeningApi}
          onOpenListening={openListening}
          onWordLookupOpenChange={setWordLookupOpen}
          onLearningChange={onLearningChange}
          onCatalogStats={onCatalogStats}
          onCloseDrawer={() => setDrawerOpen(false)}
          onToggleAutoAdvance={toggleAutoAdvance}
          onSelectPool={choosePool}
        />
      ) : (
        <div className="feed-status">
          <p>{t("feed.loading")}</p>
        </div>
      )}
    </div>
  );
}

function FeedScroller({
  pool,
  poolIndex,
  poolMode,
  panel,
  textSelected,
  wordLookupOpen,
  drawerOpen,
  autoAdvance,
  learningRevision,
  setPanel,
  scrollerRef,
  onListeningApi,
  onOpenListening,
  onWordLookupOpenChange,
  onLearningChange,
  onCatalogStats,
  onCloseDrawer,
  onToggleAutoAdvance,
  onSelectPool,
}: {
  pool: FeedPool;
  poolIndex: PoolIndexFile | null;
  poolMode: PoolMode;
  panel: ShellPanel;
  textSelected: boolean;
  wordLookupOpen: boolean;
  drawerOpen: boolean;
  autoAdvance: boolean;
  learningRevision: number;
  setPanel: (panel: ShellPanel) => void;
  scrollerRef: RefObject<HTMLDivElement | null>;
  onListeningApi: (api: ListeningApi | null) => void;
  onOpenListening: () => void;
  onWordLookupOpenChange: (open: boolean) => void;
  onLearningChange: () => void;
  onCatalogStats: (stats: CatalogProgress) => void;
  onCloseDrawer: () => void;
  onToggleAutoAdvance: () => void;
  onSelectPool: (pool: FeedPool) => void;
}) {
  const { locale, t, formatError } = useI18n();
  const { entries, activeKey, ready, error, registerActive, catalogItems, jumpToItem, initialScrollIndex, scrollTarget } = useFeed({
    pool,
    mode: poolMode,
    learningRevision,
  });
  const initialScrolled = useRef(false);
  const advanceTimer = useRef<number | null>(null);
  const autoAdvanceRef = useRef(autoAdvance);
  const panelRef = useRef(panel);
  const drawerOpenRef = useRef(drawerOpen);

  useEffect(() => {
    autoAdvanceRef.current = autoAdvance;
    panelRef.current = panel;
    drawerOpenRef.current = drawerOpen;
  }, [autoAdvance, drawerOpen, panel]);

  const activeIndex = entries.findIndex((entry) => entry.key === activeKey);
  const activeEntry = activeIndex >= 0 ? entries[activeIndex] : null;
  const nextEntry = activeIndex >= 0 ? entries[activeIndex + 1] ?? null : null;
  const activeAudioUrl = activeEntry ? mediaUrl(preferredAudioTrack(activeEntry.item.audio)) : null;
  const nextAudioUrl = nextEntry ? mediaUrl(preferredAudioTrack(nextEntry.item.audio)) : null;
  const activeTitle = activeEntry
    ? resolveLocalizedText(activeEntry.item.data?.title, locale) || activeEntry.item.question
    : "";
  const catalogIndex = activeEntry ? catalogItems.findIndex((item) => item.id === activeEntry.item.id) : -1;

  const scrollBySlides = useCallback(
    (delta: number) => {
      const scroller = scrollerRef.current;
      if (!scroller || !scroller.clientHeight) return;
      const index = Math.round(scroller.scrollTop / scroller.clientHeight);
      const next = index + delta;
      const count = scroller.querySelectorAll("[data-key]").length;
      if (next < 0 || next >= count) return;
      scroller.scrollTo({ top: next * scroller.clientHeight, behavior: "smooth" });
    },
    [scrollerRef],
  );

  const onEnded = useCallback(() => {
    if (!autoAdvanceRef.current || panelRef.current !== "main" || drawerOpenRef.current) return;
    const scroller = scrollerRef.current;
    if (!scroller || !scroller.clientHeight) return;
    const height = scroller.clientHeight;
    const index = Math.round(scroller.scrollTop / height);
    const nodes = scroller.querySelectorAll<HTMLElement>("[data-key]");
    const fromKey = nodes[index]?.dataset.key;
    if (!fromKey || !nodes[index + 1]) return;
    if (advanceTimer.current != null) window.clearTimeout(advanceTimer.current);
    advanceTimer.current = window.setTimeout(() => {
      advanceTimer.current = null;
      const el = scrollerRef.current;
      if (!el || !autoAdvanceRef.current || panelRef.current !== "main" || drawerOpenRef.current) return;
      const nextHeight = el.clientHeight;
      if (!nextHeight) return;
      const now = Math.round(el.scrollTop / nextHeight);
      const nowNodes = el.querySelectorAll<HTMLElement>("[data-key]");
      if (nowNodes[now]?.dataset.key !== fromKey || !nowNodes[now + 1]) return;
      el.scrollTo({ top: (now + 1) * nextHeight, behavior: "smooth" });
    }, ADVANCE_PAUSE_MS);
  }, [scrollerRef]);

  const { audioRef, audioProps, controller: audio } = useFeedAudio({
    activeKey,
    activeUrl: activeAudioUrl,
    nextUrl: nextAudioUrl,
    paused: panel === "account",
    metadata: activeEntry
      ? {
          title: activeTitle,
          artist: "ListenFeed",
          album: `#${activeEntry.item.seq}`,
        }
      : null,
    onEnded,
    onPrevTrack: () => scrollBySlides(-1),
    onNextTrack: () => scrollBySlides(1),
  });

  const settleActive = useCallback(
    (key: string) => {
      setPanel(panel === "listening" && key !== activeKey ? "main" : panel);
      registerActive(key);
    },
    [activeKey, panel, registerActive, setPanel],
  );

  useEffect(() => {
    onCatalogStats({
      current: catalogIndex >= 0 ? catalogIndex + 1 : 0,
      total: catalogItems.length,
    });
  }, [catalogIndex, catalogItems.length, onCatalogStats]);

  useEffect(() => {
    return () => {
      if (advanceTimer.current != null) window.clearTimeout(advanceTimer.current);
    };
  }, []);

  useLayoutEffect(() => {
    if (initialScrolled.current || !ready || entries.length === 0) return;
    const scroller = scrollerRef.current;
    if (!scroller) return;
    if (initialScrollIndex > 0) {
      const height = scroller.clientHeight;
      if (!height) return;
      scroller.scrollTop = initialScrollIndex * height;
    }
    initialScrolled.current = true;
  }, [entries.length, initialScrollIndex, ready, scrollerRef]);

  useEffect(() => {
    if (!scrollTarget) return;
    const scroller = scrollerRef.current;
    if (!scroller || !scroller.clientHeight) return;
    scroller.scrollTo({ top: scrollTarget.index * scroller.clientHeight, behavior: "smooth" });
  }, [scrollTarget, scrollerRef]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;

    const settle = () => {
      const height = scroller.clientHeight;
      if (!height) return;
      const index = Math.round(scroller.scrollTop / height);
      if (Math.abs(scroller.scrollTop - index * height) > height * SNAP_TOLERANCE) return;
      const nodes = scroller.querySelectorAll<HTMLElement>("[data-key]");
      const key = nodes[index]?.dataset.key;
      if (key) settleActive(key);
    };

    let timer: number | undefined;
    const onScroll = () => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(settle, 120);
    };
    const hasScrollEnd = "onscrollend" in window;
    if (hasScrollEnd) scroller.addEventListener("scrollend", settle);
    else scroller.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      if (hasScrollEnd) scroller.removeEventListener("scrollend", settle);
      else scroller.removeEventListener("scroll", onScroll);
      if (timer) window.clearTimeout(timer);
    };
  }, [entries, scrollerRef, settleActive]);

  const smartEmpty = isSmartPoolSlug(pool.slug) && pool.slug !== "@challenge";
  const locked = shouldLockVerticalScroll(panel, textSelected, wordLookupOpen, drawerOpen);
  let body = null;
  if (error) {
    body = (
      <div className="feed-status">
        <p>{t("feed.loadFailed", { error: formatError(error, "errors.feedLoadFailed") })}</p>
      </div>
    );
  } else if (!ready && entries.length === 0) {
    body = (
      <div className="feed-status">
        <p>{t("feed.loading")}</p>
      </div>
    );
  } else if (entries.length === 0) {
    body = (
      <div className="feed-status stack">
        <p>{t(smartEmpty ? (pool.slug === "@ambient" ? "pool.emptyAmbient" : "pool.emptyReview") : "feed.empty")}</p>
        {smartEmpty && (
          <div className="feed-status-actions">
            <button
              type="button"
              className="mini-action"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => onSelectPool({ visibility: pool.visibility, slug: "all" })}
            >
              {t("pool.jumpAll")}
            </button>
            <button
              type="button"
              className="mini-action"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => onSelectPool({ visibility: pool.visibility, slug: "@challenge" })}
            >
              {t("pool.jumpChallenge")}
            </button>
          </div>
        )}
      </div>
    );
  } else {
    body = (
      <div className={`feed${locked ? " locked" : ""}`} ref={scrollerRef}>
        {entries.map((entry) => (
          <div className="slide" key={entry.key} data-key={entry.key}>
            <FeedSurface
              item={entry.item}
              isActive={entry.key === activeKey}
              listeningOpen={entry.key === activeKey && panel === "listening"}
              poolMode={poolMode}
              audio={audio}
              onOpenAccount={() => setPanel("account")}
              onCloseListening={() => setPanel("main")}
              onOpenListening={onOpenListening}
              onListeningApi={onListeningApi}
              onWordLookupOpenChange={onWordLookupOpenChange}
              onLearningChange={onLearningChange}
            />
          </div>
        ))}
      </div>
    );
  }

  return (
    <>
      {!error && <audio ref={audioRef} {...audioProps} />}
      {body}
      <PoolDrawer
        open={drawerOpen}
        pool={pool}
        index={poolIndex}
        mode={poolMode}
        items={catalogItems}
        activeItemId={activeEntry?.item.id ?? null}
        autoAdvance={autoAdvance}
        learningRevision={learningRevision}
        onClose={onCloseDrawer}
        onToggleAutoAdvance={onToggleAutoAdvance}
        onSelectItem={(itemId) => {
          if (panel === "listening") setPanel("main");
          jumpToItem(itemId);
          onCloseDrawer();
        }}
      />
    </>
  );
}
