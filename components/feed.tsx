"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { preferredAudioTrack } from "@/lib/audio-preload";
import type { FeedPool } from "@/lib/feed-source";
import { mediaUrl } from "@/lib/media";
import { loadPool, poolKey, savePool } from "@/lib/pool-selection";
import { swipeTarget, type ShellPanel, type SwipeAxis } from "@/lib/shell-swipe";
import { useFeed } from "@/lib/use-feed";
import { useFeedAudio } from "@/lib/use-feed-audio";
import { AccountSheet } from "./account-sheet";
import { FeedSurface } from "./feed-surface";
import { useI18n } from "./i18n-provider";
import { PoolBar } from "./pool-bar";

const SNAP_TOLERANCE = 0.1;
const AXIS_PX = 8;

type ListeningApi = {
  enter: () => void;
  leave: () => void;
};

export function Feed() {
  const [pool, setPool] = useState<FeedPool>(() => loadPool());
  const [panel, setPanel] = useState<ShellPanel>("main");
  const gestureRef = useRef<{ x: number; y: number; axis: SwipeAxis; id: number } | null>(null);
  const listeningApi = useRef<ListeningApi | null>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);

  const onListeningApi = useCallback((api: ListeningApi | null) => {
    listeningApi.current = api;
  }, []);

  const openListening = useCallback(() => {
    listeningApi.current?.enter();
    setPanel("listening");
  }, []);

  const choosePool = (next: FeedPool) => {
    savePool(next);
    setPool(next);
    setPanel("main");
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    gestureRef.current = { x: event.clientX, y: event.clientY, axis: "none", id: event.pointerId };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.id !== event.pointerId || gesture.axis !== "none") return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (Math.hypot(dx, dy) < AXIS_PX) return;
    gesture.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
    if (gesture.axis === "x") scrollerRef.current?.classList.add("gesture-lock");
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    gestureRef.current = null;
    scrollerRef.current?.classList.remove("gesture-lock");
    if (event.type === "pointercancel" || !gesture || gesture.id !== event.pointerId) return;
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
        onSelect={choosePool}
        onNeedLogin={() => setPanel("account")}
      />
      <AccountSheet open={panel === "account"} pool={pool} onClose={() => setPanel("main")} onSelectPool={choosePool} />
      <FeedScroller
        key={poolKey(pool)}
        pool={pool}
        panel={panel}
        setPanel={setPanel}
        scrollerRef={scrollerRef}
        onListeningApi={onListeningApi}
        onOpenListening={openListening}
      />
    </div>
  );
}

function FeedScroller({
  pool,
  panel,
  setPanel,
  scrollerRef,
  onListeningApi,
  onOpenListening,
}: {
  pool: FeedPool;
  panel: ShellPanel;
  setPanel: (panel: ShellPanel) => void;
  scrollerRef: RefObject<HTMLDivElement | null>;
  onListeningApi: (api: ListeningApi | null) => void;
  onOpenListening: () => void;
}) {
  const { t, formatError } = useI18n();
  const { entries, activeKey, ready, error, registerActive } = useFeed(pool);

  const activeIndex = entries.findIndex((entry) => entry.key === activeKey);
  const activeEntry = activeIndex >= 0 ? entries[activeIndex] : null;
  const nextEntry = activeIndex >= 0 ? entries[activeIndex + 1] ?? null : null;
  const activeAudioUrl = activeEntry ? mediaUrl(preferredAudioTrack(activeEntry.item.audio)) : null;
  const nextAudioUrl = nextEntry ? mediaUrl(preferredAudioTrack(nextEntry.item.audio)) : null;

  const { audioRef, audioProps, controller: audio } = useFeedAudio({
    activeKey,
    activeUrl: activeAudioUrl,
    nextUrl: nextAudioUrl,
    paused: panel === "account",
  });

  const settleActive = useCallback((key: string) => {
    setPanel(panel === "listening" && key !== activeKey ? "main" : panel);
    registerActive(key);
  }, [activeKey, panel, registerActive, setPanel]);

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

  if (error) {
    return (
      <div className="feed-status">
        <p>{t("feed.loadFailed", { error: formatError(error, "errors.feedLoadFailed") })}</p>
      </div>
    );
  }

  if (!ready && entries.length === 0) {
    return (
      <div className="feed-status">
        <p>{t("feed.loading")}</p>
      </div>
    );
  }

  if (entries.length === 0) {
    return (
      <div className="feed-status">
        <p>{t("feed.empty")}</p>
      </div>
    );
  }

  const locked = panel !== "main";

  return (
    <>
      <audio ref={audioRef} {...audioProps} />
      <div className={`feed${locked ? " locked" : ""}`} ref={scrollerRef}>
        {entries.map((entry) => (
          <div className="slide" key={entry.key} data-key={entry.key}>
            <FeedSurface
              item={entry.item}
              isActive={entry.key === activeKey}
              listeningOpen={entry.key === activeKey && panel === "listening"}
              audio={audio}
              onOpenAccount={() => setPanel("account")}
              onCloseListening={() => setPanel("main")}
              onOpenListening={onOpenListening}
              onListeningApi={onListeningApi}
            />
          </div>
        ))}
      </div>
    </>
  );
}
