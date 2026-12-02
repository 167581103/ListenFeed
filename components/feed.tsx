"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { useFeed } from "@/lib/use-feed";
import { swipeTarget, type ShellPanel, type SwipeAxis } from "@/lib/shell-swipe";
import { AccountSheet } from "./account-sheet";
import { FeedSurface } from "./feed-surface";

const SNAP_TOLERANCE = 0.1;
const AXIS_PX = 8;

type ListeningApi = {
  enter: () => void;
  leave: () => void;
};

export function Feed() {
  const { entries, activeKey, ready, error, registerActive } = useFeed();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<{ x: number; y: number; axis: SwipeAxis; id: number } | null>(null);
  const listeningApi = useRef<ListeningApi | null>(null);
  const [panel, setPanel] = useState<ShellPanel>("main");

  const onListeningApi = useCallback((api: ListeningApi | null) => {
    listeningApi.current = api;
  }, []);

  const settleActive = useCallback((key: string) => {
    setPanel((current) => (current === "listening" && key !== activeKey ? "main" : current));
    registerActive(key);
  }, [activeKey, registerActive]);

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
  }, [entries, settleActive]);

  const unlockFeed = () => {
    scrollerRef.current?.classList.remove("gesture-lock");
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
    unlockFeed();
    if (event.type === "pointercancel" || !gesture || gesture.id !== event.pointerId) return;
    const dx = event.clientX - gesture.x;
    const target = swipeTarget(dx, gesture.axis, panel);
    if (target === "account") setPanel("account");
    if (target === "listening") {
      listeningApi.current?.enter();
      setPanel("listening");
    }
    if (target === "close") {
      if (panel === "listening") listeningApi.current?.leave();
      setPanel("main");
    }
  };

  if (error) {
    return (
      <div className="feed-status">
        <p>加载 Feed 失败：{error}</p>
      </div>
    );
  }

  if (!ready && entries.length === 0) {
    return (
      <div className="feed-status">
        <p>正在加载…</p>
      </div>
    );
  }

  const locked = panel !== "main";

  return (
    <div
      className="app-frame"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <AccountSheet open={panel === "account"} onClose={() => setPanel("main")} />
      <div className={`feed${locked ? " locked" : ""}`} ref={scrollerRef}>
        {entries.map((entry) => (
          <div className="slide" key={entry.key} data-key={entry.key}>
            <FeedSurface
              item={entry.item}
              isActive={entry.key === activeKey}
              accountOpen={panel === "account"}
              listeningOpen={entry.key === activeKey && panel === "listening"}
              onOpenAccount={() => setPanel("account")}
              onCloseListening={() => setPanel("main")}
              onListeningApi={onListeningApi}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
