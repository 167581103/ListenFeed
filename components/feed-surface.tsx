"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { adjacentSentenceIndex, segmentIndexAtTime } from "@/lib/audio-player";
import { toCardInstance } from "@/lib/card-instance";
import type { PublishedItem } from "@/lib/feed-types";
import {
  clearCardLearning,
  loadLearningRecord,
  loadListeningMode,
  recordCardPlayed,
  recordSentenceUnderstood,
  saveListeningMode,
  toggleHardSentence,
  type ListeningPracticeMode,
} from "@/lib/learning-store";
import { createListeningSegments } from "@/lib/listening-segments";
import type { PoolMode } from "@/lib/pool-snapshot";
import type { FeedAudioController } from "@/lib/use-feed-audio";
import { AudioPlayer } from "./audio-player";
import { CardStage } from "./card-stage";
import { ChallengeStage } from "./challenge-stage";
import { useI18n } from "./i18n-provider";
import { ListeningSheet } from "./listening-sheet";
import type { TranscriptStageState } from "./templates/composite/composite-template";
import type { SelectedWord } from "./tokenized-sentence";
import { WordLookupPopup } from "./word-lookup-popup";

const recentCardPlays = new Map<string, number>();

export function FeedSurface({
  item,
  isActive,
  listeningOpen,
  poolMode = "recommended",
  audio,
  onOpenAccount,
  onCloseListening,
  onOpenListening,
  onListeningApi,
  onWordLookupOpenChange,
  onLearningChange,
}: {
  item: PublishedItem;
  isActive: boolean;
  listeningOpen: boolean;
  poolMode?: PoolMode;
  audio: FeedAudioController;
  onOpenAccount: () => void;
  onCloseListening: () => void;
  onOpenListening: () => void;
  onListeningApi: (api: { enter: () => void; leave: () => void } | null) => void;
  onWordLookupOpenChange?: (open: boolean) => void;
  onLearningChange?: () => void;
}) {
  const { t } = useI18n();
  const card = useMemo(() => toCardInstance(item), [item]);
  const segments = useMemo(
    () => createListeningSegments(item.transcript, item.durationMs),
    [item],
  );
  const indexRef = useRef(0);
  const [index, setIndex] = useState(0);
  const [understood, setUnderstood] = useState<number[]>(() => loadLearningRecord(item.id).understoodSentences);
  const [hardSentences, setHardSentences] = useState<number[]>(() => loadLearningRecord(item.id).hardSentences);
  const [listeningCompleted, setListeningCompleted] = useState(() => loadLearningRecord(item.id).listeningCompleted);
  const [revealedTranslations, setRevealedTranslations] = useState<number[]>([]);
  const [transcriptViewOpen, setTranscriptViewOpen] = useState(false);
  const [browseFull, setBrowseFull] = useState(false);
  const [selectedWord, setSelectedWord] = useState<SelectedWord | null>(null);
  const [listeningMode, setListeningMode] = useState<ListeningPracticeMode>(() => loadListeningMode());
  const hasInitialTranscript = segments.length > 0 || Boolean(item.notes);
  const [stageState, setStageState] = useState<TranscriptStageState>(() => ({
    canToggleView: hasInitialTranscript,
    transcriptViewOpen: false,
    unlocked: false,
  }));

  const taskFree =
    card.templateId === "composite" && (!Array.isArray(card.data.tasks) || card.data.tasks.length === 0);
  const showChallenge =
    poolMode === "interactive" && taskFree && segments.length > 0 && !transcriptViewOpen && !browseFull;

  const handleStageStateChange = useCallback((next: TranscriptStageState) => {
    setStageState((prev) =>
      prev.canToggleView === next.canToggleView &&
      prev.transcriptViewOpen === next.transcriptViewOpen &&
      prev.unlocked === next.unlocked
        ? prev
        : next,
    );
  }, []);

  const changeListeningMode = useCallback((mode: ListeningPracticeMode) => {
    setListeningMode(mode);
    saveListeningMode(mode);
  }, []);

  const persistUnderstood = useCallback(
    (sentenceIndex: number) => {
      if (understood.includes(sentenceIndex)) return;
      const record = recordSentenceUnderstood(item.id, sentenceIndex, segments.length);
      setUnderstood(record.understoodSentences);
      setListeningCompleted(record.listeningCompleted);
      onLearningChange?.();
    },
    [item.id, onLearningChange, segments.length, understood],
  );

  const markMissed = useCallback(
    (sentenceIndex: number) => {
      if (hardSentences.includes(sentenceIndex)) return;
      const record = toggleHardSentence(item.id, sentenceIndex, true);
      setHardSentences(record.hardSentences);
      onLearningChange?.();
    },
    [hardSentences, item.id, onLearningChange],
  );

  const toggleHard = useCallback(
    (sentenceIndex: number) => {
      const record = toggleHardSentence(item.id, sentenceIndex);
      setHardSentences(record.hardSentences);
      onLearningChange?.();
    },
    [item.id, onLearningChange],
  );

  useEffect(() => {
    if (!isActive) return;
    const now = Date.now();
    const previous = recentCardPlays.get(item.id) ?? 0;
    if (now - previous < 400) return;
    recentCardPlays.set(item.id, now);
    recordCardPlayed(item.id);
    onLearningChange?.();
  }, [isActive, item.id, onLearningChange]);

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
    if (showChallenge) {
      const segment = segments[indexRef.current];
      if (segment) audio.playSegment(segment.startMs, segment.endMs);
      return;
    }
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
    persistUnderstood(index);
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
    setHardSentences([]);
    setListeningCompleted(false);
    clearCardLearning(item.id);
    onLearningChange?.();
  }, [item.id, onLearningChange]);

  const revealed = understood.includes(index);
  const translationRevealed = revealedTranslations.includes(index);
  const segment = segments[index] ?? null;
  const progress = isActive ? audio.progress : 0;
  const transcriptUnlocked = stageState.unlocked || listeningCompleted;
  const activeSelectedWord =
    isActive && selectedWord && wordScopeMatches(selectedWord.tokenKey, listeningOpen, showChallenge, transcriptViewOpen, index)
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
          {showChallenge ? (
            <ChallengeStage
              item={item}
              segments={segments}
              hardSentences={hardSentences}
              isActive={isActive}
              glossary={item.glossary}
              language={item.features?.language}
              mode={listeningMode === "blind" ? "word_tiles" : listeningMode}
              onModeChange={changeListeningMode}
              onSolved={persistUnderstood}
              onMissed={markMissed}
              onToggleHard={toggleHard}
              onBrowseFull={() => {
                setBrowseFull(true);
                audio.playFull();
              }}
              onIndexChange={(next) => {
                indexRef.current = next;
                setIndex(next);
              }}
              activeWordKey={activeSelectedWord?.tokenKey ?? null}
              onSelectWord={setSelectedWord}
              playSegment={audio.playSegment}
            />
          ) : (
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
          )}
        </div>

        {listeningOpen && (
          <ListeningSheet
            index={index}
            total={segments.length}
            segment={segment}
            allSegments={segments}
            glossary={item.glossary}
            language={item.features?.language}
            seed={`${item.id}:${index}`}
            mode={listeningMode}
            onModeChange={changeListeningMode}
            isHard={hardSentences.includes(index)}
            onToggleHard={() => toggleHard(index)}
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
            onMissed={() => markMissed(index)}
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

function wordScopeMatches(
  tokenKey: string,
  listeningOpen: boolean,
  showChallenge: boolean,
  transcriptViewOpen: boolean,
  index: number,
): boolean {
  if (listeningOpen) return tokenKey.startsWith(`listening-${index}:`);
  if (showChallenge) return tokenKey.startsWith("challenge-");
  if (transcriptViewOpen) return tokenKey.startsWith("presentation-");
  return false;
}

function clampSentenceIndex(sentenceIndex: number, length: number): number {
  if (length <= 0) return 0;
  const sentence = Number.isFinite(sentenceIndex) ? Math.trunc(sentenceIndex) : 0;
  if (sentence < 0) return 0;
  if (sentence >= length) return length - 1;
  return sentence;
}

function extractLinePosition(tokenKey: string | undefined): number | undefined {
  if (!tokenKey) return undefined;
  const match = /^(?:listening|presentation|challenge)-(\d+):/.exec(tokenKey);
  if (!match) return undefined;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
}
