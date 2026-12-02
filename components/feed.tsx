"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { useFeed } from "@/lib/use-feed";
import { AccountSheet } from "./account-sheet";
import { FeedSurface } from "./feed-surface";

const SNAP_TOLERANCE = 0.1;
const EDGE_PX = 28;

export function Feed() {
  const { entries, activeKey, ready, error, registerActive } = useFeed();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<{ x: number; y: number; fromEdge: boolean } | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);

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
      if (key) registerActive(key);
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
  }, [entries, registerActive]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    gestureRef.current = {
      x: event.clientX,
      y: event.clientY,
      fromEdge: event.clientX <= EDGE_PX,
    };
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const start = gestureRef.current;
    gestureRef.current = null;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 1.15) return;
    if (!accountOpen && start.fromEdge && dx > 0) setAccountOpen(true);
    if (accountOpen && dx < 0) setAccountOpen(false);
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

  return (
    <div className="app-frame" onPointerDown={onPointerDown} onPointerUp={onPointerUp}>
      <AccountSheet open={accountOpen} onClose={() => setAccountOpen(false)} />
      <div className="feed" ref={scrollerRef}>
        {entries.map((entry) => (
          <div className="slide" key={entry.key} data-key={entry.key}>
            <FeedSurface
              item={entry.item}
              isActive={entry.key === activeKey}
              suspended={accountOpen}
              onOpenAccount={() => setAccountOpen(true)}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
