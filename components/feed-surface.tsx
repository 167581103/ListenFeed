"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AudioPreloadMode } from "@/lib/audio-preload";
import { toCardInstance } from "@/lib/card-instance";
import type { PublishedItem } from "@/lib/feed-types";
import { createListeningSegments } from "@/lib/listening-segments";
import { mediaUrl } from "@/lib/media";
import { CardStage } from "./card-stage";
import { ListeningSheet } from "./listening-sheet";

const SEGMENT_TOLERANCE_SEC = 0.03;
const BUFFER_DELAY_MS = 150;

export function FeedSurface({
  item,
  isActive,
  preload,
  accountOpen,
  listeningOpen,
  onOpenAccount,
  onCloseListening,
  onListeningApi,
}: {
  item: PublishedItem;
  isActive: boolean;
  preload: AudioPreloadMode;
  accountOpen: boolean;
  listeningOpen: boolean;
  onOpenAccount: () => void;
  onCloseListening: () => void;
  onListeningApi: (api: { enter: () => void; leave: () => void } | null) => void;
}) {
  const card = useMemo(() => toCardInstance(item), [item]);
  const segments = useMemo(
    () => createListeningSegments(item.transcript, item.durationMs),
    [item],
  );
  const audioRef = useRef<HTMLAudioElement>(null);
  const startedRef = useRef(false);
  const segmentEndRef = useRef<number | null>(null);
  const suppressRef = useRef(false);
  const indexRef = useRef(0);
  const bufferTimerRef = useRef<number | null>(null);
  const [progress, setProgress] = useState(0);
  const [index, setIndex] = useState(0);
  const [understood, setUnderstood] = useState<number[]>([]);
  const [buffering, setBuffering] = useState(false);
  const [playBlocked, setPlayBlocked] = useState(false);

  const cancelBufferTimer = useCallback(() => {
    if (bufferTimerRef.current !== null) {
      window.clearTimeout(bufferTimerRef.current);
      bufferTimerRef.current = null;
    }
  }, []);

  const clearBuffering = useCallback(() => {
    cancelBufferTimer();
    setBuffering(false);
  }, [cancelBufferTimer]);

  const scheduleBuffering = useCallback(() => {
    if (bufferTimerRef.current !== null) return;
    bufferTimerRef.current = window.setTimeout(() => {
      bufferTimerRef.current = null;
      setBuffering(true);
    }, BUFFER_DELAY_MS);
  }, []);

  const startPlayback = useCallback(
    (audio: HTMLAudioElement) => {
      if (audio.readyState < 3) scheduleBuffering();
      void audio
        .play()
        .then(() => {
          setPlayBlocked(false);
        })
        .catch(() => {
          clearBuffering();
          setPlayBlocked(true);
        });
    },
    [clearBuffering, scheduleBuffering],
  );

  useEffect(() => () => cancelBufferTimer(), [cancelBufferTimer]);

  const playSegment = (nextIndex: number) => {
    const audio = audioRef.current;
    const segment = segments[nextIndex];
    if (!audio || !segment) return;
    indexRef.current = nextIndex;
    segmentEndRef.current = segment.endMs / 1000;
    audio.currentTime = segment.startMs / 1000;
    startedRef.current = true;
    startPlayback(audio);
  };

  const replaySentence = () => {
    playSegment(indexRef.current);
  };

  const replayFull = () => {
    const audio = audioRef.current;
    if (!audio) return;
    segmentEndRef.current = null;
    audio.currentTime = 0;
    setProgress(0);
    startedRef.current = true;
    startPlayback(audio);
  };

  const resumePlayback = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (listeningOpen) {
      replaySentence();
      return;
    }
    segmentEndRef.current = null;
    if (audio.ended) {
      audio.currentTime = 0;
      setProgress(0);
    }
    startedRef.current = true;
    startPlayback(audio);
  };

  const enterListening = () => {
    suppressRef.current = true;
    if (segments.length === 0) return;
    playSegment(indexRef.current);
  };

  const leaveListening = () => {
    suppressRef.current = true;
    segmentEndRef.current = null;
    const audio = audioRef.current;
    if (audio?.paused) startPlayback(audio);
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

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!isActive) {
      audio.pause();
      cancelBufferTimer();
      startedRef.current = false;
      segmentEndRef.current = null;
      return;
    }
    if (accountOpen) {
      audio.pause();
      cancelBufferTimer();
      return;
    }
    if (suppressRef.current) {
      suppressRef.current = false;
      return;
    }
    if (listeningOpen) return;
    if (!startedRef.current) {
      audio.currentTime = 0;
      startedRef.current = true;
    }
    if (audio.paused) startPlayback(audio);
  }, [isActive, accountOpen, listeningOpen, cancelBufferTimer, startPlayback]);

  const showSentence = (nextIndex: number) => {
    suppressRef.current = true;
    setIndex(nextIndex);
    playSegment(nextIndex);
  };

  const onPrimary = () => {
    if (understood.includes(index)) {
      if (index >= segments.length - 1) {
        suppressRef.current = true;
        replayFull();
        return;
      }
      showSentence(index + 1);
      return;
    }
    setUnderstood((current) => (current.includes(index) ? current : [...current, index]));
  };

  const revealed = understood.includes(index);
  const segment = segments[index] ?? null;
  const showBuffering = buffering && isActive && !accountOpen;
  const showPlayBlocked = playBlocked && isActive && !accountOpen;

  return (
    <article className="surface">
      <div className="surface-main">
        <header className="surface-top">
          <button type="button" className="account-entry" onClick={onOpenAccount}>
            账号
          </button>
          <span className="card-id" title={item.id}>#{item.seq}</span>
        </header>

        <div className="surface-stage">
          <CardStage card={card} progress={progress} />
        </div>

        {listeningOpen && (
          <ListeningSheet
            index={index}
            total={segments.length}
            segment={segment}
            revealed={revealed}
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
          />
        )}
      </div>

      <div className="surface-player">
        <div className={`track${showBuffering ? " buffering" : ""}`} aria-hidden="true">
          <span style={{ width: `${progress * 100}%` }} />
        </div>
        <button
          type="button"
          className={`replay${showPlayBlocked ? " blocked" : ""}`}
          onClick={showPlayBlocked ? resumePlayback : listeningOpen ? replaySentence : replayFull}
          aria-label={showPlayBlocked ? "播放音频" : listeningOpen ? "重播当前句" : "Replay audio"}
        >
          {showPlayBlocked ? (
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
              <path d="M8 5v14l11-7z" />
            </svg>
          ) : (
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 4v6h6" />
              <path d="M5.3 15a8 8 0 1 0 .7-7.6L4 10" />
            </svg>
          )}
        </button>
        <audio
          ref={audioRef}
          preload={preload}
          onWaiting={() => {
            if (isActive && !accountOpen) scheduleBuffering();
          }}
          onStalled={() => {
            if (isActive && !accountOpen) scheduleBuffering();
          }}
          onCanPlay={clearBuffering}
          onPlaying={() => {
            clearBuffering();
            setPlayBlocked(false);
          }}
          onPause={clearBuffering}
          onError={clearBuffering}
          onTimeUpdate={(event) => {
            const audio = event.currentTarget;
            if (audio.duration) setProgress(audio.currentTime / audio.duration);
            const end = segmentEndRef.current;
            if (end != null && audio.currentTime >= end - SEGMENT_TOLERANCE_SEC) audio.pause();
          }}
          onEnded={() => {
            clearBuffering();
            setProgress(1);
          }}
        >
          {card.audio.webm ? <source src={mediaUrl(card.audio.webm)} type="audio/webm; codecs=opus" /> : null}
          <source src={mediaUrl(card.audio.mp3)} type="audio/mpeg" />
        </audio>
      </div>
    </article>
  );
}
