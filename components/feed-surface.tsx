"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toCardInstance } from "@/lib/card-instance";
import type { PublishedItem } from "@/lib/feed-types";
import { mediaUrl } from "@/lib/media";
import { CardStage } from "./card-stage";

export function FeedSurface({
  item,
  isActive,
  suspended,
  onOpenAccount,
}: {
  item: PublishedItem;
  isActive: boolean;
  suspended: boolean;
  onOpenAccount: () => void;
}) {
  const card = useMemo(() => toCardInstance(item), [item]);
  const audioRef = useRef<HTMLAudioElement>(null);
  const startedRef = useRef(false);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!isActive) {
      audio.pause();
      startedRef.current = false;
      return;
    }
    if (suspended) {
      audio.pause();
      return;
    }
    if (!startedRef.current) {
      audio.currentTime = 0;
      setProgress(0);
      startedRef.current = true;
    }
    void audio.play().catch(() => {});
  }, [isActive, suspended]);

  const replay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = 0;
    setProgress(0);
    void audio.play().catch(() => {});
  };

  return (
    <article className="surface">
      <header className="surface-top">
        <button type="button" className="account-entry" onClick={onOpenAccount}>
          账号
        </button>
        <span className="card-id" title={item.id}>#{item.seq}</span>
      </header>

      <div className="surface-player">
        <div className="track" aria-hidden="true">
          <span style={{ width: `${progress * 100}%` }} />
        </div>
        <button type="button" className="replay" onClick={replay} aria-label="Replay audio">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 4v6h6" />
            <path d="M5.3 15a8 8 0 1 0 .7-7.6L4 10" />
          </svg>
        </button>
        <audio
          ref={audioRef}
          preload="metadata"
          onTimeUpdate={(event) => {
            const audio = event.currentTarget;
            if (!audio.duration) return;
            setProgress(audio.currentTime / audio.duration);
          }}
          onEnded={() => setProgress(1)}
        >
          <source src={mediaUrl(card.audio.webm)} type="audio/webm; codecs=opus" />
          <source src={mediaUrl(card.audio.mp3)} type="audio/mpeg" />
        </audio>
      </div>

      <div className="surface-stage">
        <CardStage card={card} progress={progress} />
      </div>
    </article>
  );
}
