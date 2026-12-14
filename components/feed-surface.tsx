"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toCardInstance } from "@/lib/card-instance";
import type { PublishedItem } from "@/lib/feed-types";
import { createListeningSegments } from "@/lib/listening-segments";
import type { FeedAudioController } from "@/lib/use-feed-audio";
import { CardStage } from "./card-stage";
import { useI18n } from "./i18n-provider";
import { ListeningSheet } from "./listening-sheet";

export function FeedSurface({
  item,
  isActive,
  listeningOpen,
  audio,
  onOpenAccount,
  onCloseListening,
  onOpenListening,
  onListeningApi,
}: {
  item: PublishedItem;
  isActive: boolean;
  listeningOpen: boolean;
  audio: FeedAudioController;
  onOpenAccount: () => void;
  onCloseListening: () => void;
  onOpenListening: () => void;
  onListeningApi: (api: { enter: () => void; leave: () => void } | null) => void;
}) {
  const { t } = useI18n();
  const card = useMemo(() => toCardInstance(item), [item]);
  const segments = useMemo(
    () => createListeningSegments(item.transcript, item.durationMs),
    [item],
  );
  const indexRef = useRef(0);
  const [index, setIndex] = useState(0);
  const [understood, setUnderstood] = useState<number[]>([]);
  const [revealedTranslations, setRevealedTranslations] = useState<number[]>([]);

  const playSegment = (nextIndex: number) => {
    const segment = segments[nextIndex];
    if (!segment) return;
    indexRef.current = nextIndex;
    audio.playSegment(segment.startMs, segment.endMs);
  };

  const replaySentence = () => {
    playSegment(indexRef.current);
  };

  const replayFull = () => {
    audio.playFull();
  };

  const resumePlayback = () => {
    if (listeningOpen) {
      if (audio.pausedAtSegmentEnd || audio.playBlocked) {
        replaySentence();
      } else {
        audio.resume();
      }
      return;
    }
    audio.resume();
  };

  const togglePlayback = () => {
    if (isActive && audio.playing) {
      audio.pause();
      return;
    }
    resumePlayback();
  };

  const enterListening = () => {
    if (segments.length === 0) return;
    playSegment(indexRef.current);
  };

  const leaveListening = () => {
    audio.resume({ clearSegment: true });
  };

  const apiRef = useRef<{ enter: () => void; leave: () => void }>({
    enter: () => {},
    leave: () => {},
  });

  useEffect(() => {
    apiRef.current.enter = enterListening;
    apiRef.current.leave = leaveListening;
  });

  useEffect(() => {
    if (!isActive) return;
    const api = {
      enter: () => apiRef.current.enter(),
      leave: () => apiRef.current.leave(),
    };
    onListeningApi(api);
    return () => onListeningApi(null);
  }, [isActive, onListeningApi]);

  const showSentence = (nextIndex: number) => {
    setIndex(nextIndex);
    playSegment(nextIndex);
  };

  const playSentence = (sentenceIndex: number) => {
    if (segments.length === 0) return;
    playSegment(clampSentenceIndex(sentenceIndex, segments.length));
  };

  const jumpToSentence = (sentenceIndex: number) => {
    const next = clampSentenceIndex(sentenceIndex, segments.length);
    indexRef.current = next;
    setIndex(next);
    onOpenListening();
  };

  const onPrimary = () => {
    if (understood.includes(index)) {
      if (index >= segments.length - 1) {
        replayFull();
        return;
      }
      showSentence(index + 1);
      return;
    }
    setUnderstood((current) => (current.includes(index) ? current : [...current, index]));
  };

  const revealed = understood.includes(index);
  const translationRevealed = revealedTranslations.includes(index);
  const segment = segments[index] ?? null;
  const progress = isActive ? audio.progress : 0;
  const isPlaying = isActive && audio.playing;
  const showBuffering = isActive && audio.buffering;
  const showPlayBlocked = isActive && audio.playBlocked;

  return (
    <article className="surface">
      <div className="surface-main">
        <header className="surface-top">
          <button type="button" className="account-entry" onClick={onOpenAccount}>
            {t("surface.account")}
          </button>
          <span className="card-id" title={item.id}>#{item.seq}</span>
        </header>

        <div className="surface-stage">
          <CardStage
            card={card}
            progress={progress}
            onJumpToSentence={jumpToSentence}
            onPlaySentence={playSentence}
            onReplayFull={replayFull}
          />
        </div>

        {listeningOpen && (
          <ListeningSheet
            index={index}
            total={segments.length}
            segment={segment}
            revealed={revealed}
            translationRevealed={translationRevealed}
            notes={item.notes}
            onClose={() => {
              leaveListening();
              onCloseListening();
            }}
            onPrev={() => {
              if (index > 0) showSentence(index - 1);
            }}
            onReplay={replaySentence}
            onPrimary={onPrimary}
            onRevealTranslation={() => {
              setRevealedTranslations((current) => (current.includes(index) ? current : [...current, index]));
            }}
          />
        )}
      </div>

      <div className="surface-player">
        <button
          type="button"
          className={`player-control${showPlayBlocked ? " blocked" : ""}`}
          onClick={togglePlayback}
          aria-label={isPlaying ? t("surface.pauseAudio") : t("surface.playAudio")}
        >
          {isPlaying ? (
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
              <rect x="6" y="5" width="4" height="14" rx="1" />
              <rect x="14" y="5" width="4" height="14" rx="1" />
            </svg>
          ) : (
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
              <path d="M8 5v14l11-7z" />
            </svg>
          )}
        </button>
        <div className={`track${showBuffering ? " buffering" : ""}`} aria-hidden="true">
          <span style={{ width: `${progress * 100}%` }} />
        </div>
        <button
          type="button"
          className="player-control replay"
          onClick={listeningOpen ? replaySentence : replayFull}
          aria-label={listeningOpen ? t("surface.replaySentence") : t("surface.replayAudio")}
        >
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 4v6h6" />
            <path d="M5.3 15a8 8 0 1 0 .7-7.6L4 10" />
          </svg>
        </button>
      </div>
    </article>
  );
}

function clampSentenceIndex(sentenceIndex: number, length: number): number {
  if (length <= 0) return 0;
  const index = Number.isFinite(sentenceIndex) ? Math.trunc(sentenceIndex) : 0;
  if (index < 0) return 0;
  if (index >= length) return length - 1;
  return index;
}
