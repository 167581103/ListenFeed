"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { adjacentSentenceIndex, segmentIndexAtTime } from "@/lib/audio-player";
import { toCardInstance } from "@/lib/card-instance";
import type { PublishedItem } from "@/lib/feed-types";
import { createListeningSegments } from "@/lib/listening-segments";
import type { FeedAudioController } from "@/lib/use-feed-audio";
import { AudioPlayer } from "./audio-player";
import { CardStage } from "./card-stage";
import { useI18n } from "./i18n-provider";
import { ListeningSheet } from "./listening-sheet";
import type { TranscriptStageState } from "./templates/composite/composite-template";
import type { SelectedWord } from "./tokenized-sentence";
import { WordLookupPopup } from "./word-lookup-popup";

export function FeedSurface({
  item,
  isActive,
  listeningOpen,
  audio,
  onOpenAccount,
  onCloseListening,
  onOpenListening,
  onListeningApi,
  onWordLookupOpenChange,
}: {
  item: PublishedItem;
  isActive: boolean;
  listeningOpen: boolean;
  audio: FeedAudioController;
  onOpenAccount: () => void;
  onCloseListening: () => void;
  onOpenListening: () => void;
  onListeningApi: (api: { enter: () => void; leave: () => void } | null) => void;
  onWordLookupOpenChange?: (open: boolean) => void;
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
  const [listeningCompleted, setListeningCompleted] = useState(false);
  const [revealedTranslations, setRevealedTranslations] = useState<number[]>([]);
  const [transcriptViewOpen, setTranscriptViewOpen] = useState(false);
  const [selectedWord, setSelectedWord] = useState<SelectedWord | null>(null);
  const hasInitialTranscript = segments.length > 0 || Boolean(item.notes);
  const [stageState, setStageState] = useState<TranscriptStageState>(() => ({
    canToggleView: hasInitialTranscript,
    transcriptViewOpen: false,
    unlocked: false,
  }));

  const handleStageStateChange = useCallback((next: TranscriptStageState) => {
    setStageState((prev) =>
      prev.canToggleView === next.canToggleView &&
      prev.transcriptViewOpen === next.transcriptViewOpen &&
      prev.unlocked === next.unlocked
        ? prev
        : next,
    );
  }, []);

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

  const togglePlayback = () => {
    if (isActive && audio.playing) {
      audio.pause();
      return;
    }
    audio.resume();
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
    const clamped = clampSentenceIndex(nextIndex, segments.length);
    setSelectedWord(null);
    setIndex(clamped);
    playSegment(clamped);
  };

  const playSentence = (sentenceIndex: number) => {
    if (segments.length === 0) return;
    playSegment(clampSentenceIndex(sentenceIndex, segments.length));
  };

  const jumpToSentence = (sentenceIndex: number) => {
    const next = clampSentenceIndex(sentenceIndex, segments.length);
    indexRef.current = next;
    setSelectedWord(null);
    setIndex(next);
    onOpenListening();
  };

  const onPrimary = () => {
    if (understood.includes(index)) {
      if (index >= segments.length - 1) {
        if (segments.length > 0) setListeningCompleted(true);
        replayFull();
        return;
      }
      showSentence(index + 1);
      return;
    }
    setUnderstood((current) => {
      const next = current.includes(index) ? current : [...current, index];
      if (segments.length > 0 && next.length >= segments.length) {
        setListeningCompleted(true);
      }
      return next;
    });
  };

  const handleStepSentence = (direction: -1 | 1) => {
    if (segments.length === 0) return;
    const current = segmentIndexAtTime(segments, isActive ? audio.currentTimeMs : 0);
    const target = adjacentSentenceIndex(segments, current, direction);
    if (target < 0) return;
    if (direction === 1 && target === current) return;
    const segment = segments[target];
    if (!segment) return;
    audio.seek(segment.startMs, { segmentEndMs: null, autoplay: true });
  };

  const handleSeek = (timeMs: number) => {
    audio.seek(timeMs, { segmentEndMs: null, autoplay: true });
  };

  const handleToggleTranscript = () => {
    if (!stageState.canToggleView) return;
    setSelectedWord(null);
    setTranscriptViewOpen((open) => !open);
  };

  const handleResetListening = useCallback(() => {
    setSelectedWord(null);
    setUnderstood([]);
    setListeningCompleted(false);
  }, []);

  const revealed = understood.includes(index);
  const translationRevealed = revealedTranslations.includes(index);
  const segment = segments[index] ?? null;
  const progress = isActive ? audio.progress : 0;
  const transcriptUnlocked = stageState.unlocked || listeningCompleted;
  const expectedWordScope = listeningOpen ? `listening-${index}:` : transcriptViewOpen ? "presentation-" : "";
  const activeSelectedWord =
    isActive && selectedWord && expectedWordScope !== "" && selectedWord.tokenKey.startsWith(expectedWordScope)
      ? selectedWord
      : null;
  const wordLookupOpen = activeSelectedWord !== null;

  useEffect(() => {
    if (!isActive || !onWordLookupOpenChange) return;
    onWordLookupOpenChange(wordLookupOpen);
    return () => onWordLookupOpenChange(false);
  }, [isActive, onWordLookupOpenChange, wordLookupOpen]);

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
            transcriptViewOpen={transcriptViewOpen}
            externalUnlocked={listeningCompleted}
            activeWordKey={activeSelectedWord?.tokenKey ?? null}
            onSelectWord={setSelectedWord}
            onTranscriptViewChange={(open) => {
              setSelectedWord(null);
              setTranscriptViewOpen(open);
            }}
            onTranscriptStateChange={handleStageStateChange}
            onResetListening={handleResetListening}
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
            glossary={item.glossary}
            activeWordKey={activeSelectedWord?.tokenKey ?? null}
            revealed={revealed}
            translationRevealed={translationRevealed}
            notes={item.notes}
            onSelectWord={setSelectedWord}
            onClose={() => {
              setSelectedWord(null);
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

        <WordLookupPopup
          selection={activeSelectedWord}
          language={item.features?.language}
          currentCardId={item.id}
          currentLinePosition={extractLinePosition(activeSelectedWord?.tokenKey)}
          onPauseCardAudio={() => audio.pause()}
          onClose={() => setSelectedWord(null)}
        />
      </div>

      {!listeningOpen && (
        <div className="surface-player">
          <AudioPlayer
            segments={segments}
            fallbackDurationMs={item.durationMs}
            isActive={isActive}
            transcriptViewOpen={stageState.canToggleView && transcriptViewOpen}
            canToggleTranscript={stageState.canToggleView}
            transcriptUnlocked={transcriptUnlocked}
            audio={audio}
            onTogglePlay={togglePlayback}
            onPrevSentence={() => handleStepSentence(-1)}
            onNextSentence={() => handleStepSentence(1)}
            onSeek={handleSeek}
            onToggleTranscript={handleToggleTranscript}
          />
        </div>
      )}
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

function extractLinePosition(tokenKey: string | undefined): number | undefined {
  if (!tokenKey) return undefined;
  const match = /^(?:listening|presentation)-(\d+):/.exec(tokenKey);
  if (!match) return undefined;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
}
