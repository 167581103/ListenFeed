"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { adjacentSentenceIndex, segmentIndexAtTime } from "@/lib/audio-player";
import { toCardInstance } from "@/lib/card-instance";
import type { PublishedItem } from "@/lib/feed-types";
import { createListeningSegments } from "@/lib/listening-segments";
import type { FeedAudioController } from "@/lib/use-feed-audio";
import { AudioPlayer } from "./audio-player";
import { CardStage } from "./card-stage";
import { useI18n } from "./i18n-provider";
import { ListeningSheet } from "./listening-sheet";

const SEGMENT_END_RESTART_MS = 300;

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
  const explicitJumpRef = useRef(false);
  const [index, setIndex] = useState(0);
  const [ccOpen, setCcOpen] = useState(false);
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
    if (explicitJumpRef.current) {
      explicitJumpRef.current = false;
      playSegment(indexRef.current);
      return;
    }
    const target =
      isActive && audio.currentTimeMs > 0
        ? segmentIndexAtTime(segments, audio.currentTimeMs)
        : indexRef.current;
    const clamped = clampSentenceIndex(target, segments.length);
    indexRef.current = clamped;
    setIndex(clamped);
    playSegment(clamped);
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
    const clamped = clampSentenceIndex(nextIndex, segments.length);
    setIndex(clamped);
    playSegment(clamped);
  };

  const playSentence = (sentenceIndex: number) => {
    if (segments.length === 0) return;
    playSegment(clampSentenceIndex(sentenceIndex, segments.length));
  };

  const jumpToSentence = (sentenceIndex: number) => {
    const next = clampSentenceIndex(sentenceIndex, segments.length);
    explicitJumpRef.current = true;
    indexRef.current = next;
    setIndex(next);
    onOpenListening();
  };

  const handleStepSentence = (direction: -1 | 1) => {
    if (segments.length === 0) return;
    if (listeningOpen) {
      const target = adjacentSentenceIndex(segments, index, direction);
      if (target < 0) return;
      if (direction === 1 && target === index) return;
      showSentence(target);
      return;
    }

    const current = segmentIndexAtTime(segments, isActive ? audio.currentTimeMs : 0);
    const target = adjacentSentenceIndex(segments, current, direction);
    if (target < 0) return;
    if (direction === 1 && target === current) return;
    const segment = segments[target];
    if (!segment) return;
    audio.seek(segment.startMs, { segmentEndMs: null, autoplay: true });
  };

  const handleSeek = (timeMs: number, sentenceIndex: number) => {
    if (listeningOpen && segments.length > 0) {
      const clamped = clampSentenceIndex(sentenceIndex, segments.length);
      const seg = segments[clamped];
      indexRef.current = clamped;
      setIndex(clamped);
      if (seg) {
        const nearEnd = seg.endMs - timeMs < SEGMENT_END_RESTART_MS;
        const startAt = timeMs < seg.startMs || nearEnd ? seg.startMs : timeMs;
        audio.seek(startAt, { segmentEndMs: seg.endMs, autoplay: true });
        return;
      }
    }
    audio.seek(timeMs, { segmentEndMs: null, autoplay: true });
  };

  const handleToggleCc = () => {
    if (segments.length === 0) return;
    if (listeningOpen) {
      setCcOpen((open) => !open);
      return;
    }
    onOpenListening();
  };

  const translationRevealed = revealedTranslations.includes(index);
  const segment = segments[index] ?? null;
  const progress = isActive ? audio.progress : 0;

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
            revealed={ccOpen}
            translationRevealed={translationRevealed}
            notes={item.notes}
            onClose={() => {
              leaveListening();
              onCloseListening();
            }}
            onReplay={replaySentence}
            onRevealTranscript={() => setCcOpen(true)}
            onRevealTranslation={() => {
              setRevealedTranslations((current) => (current.includes(index) ? current : [...current, index]));
            }}
          />
        )}
      </div>

      <div className="surface-player">
        <AudioPlayer
          itemId={item.id}
          segments={segments}
          fallbackDurationMs={item.durationMs}
          isActive={isActive}
          listeningOpen={listeningOpen}
          ccActive={ccOpen}
          activeSentenceIndex={index}
          audio={audio}
          onTogglePlay={togglePlayback}
          onPrevSentence={() => handleStepSentence(-1)}
          onNextSentence={() => handleStepSentence(1)}
          onSeek={handleSeek}
          onToggleCc={handleToggleCc}
        />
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
