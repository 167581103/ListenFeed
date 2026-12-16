"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { ListeningPracticeMode } from "@/lib/learning-store";
import type { ListeningSegment } from "@/lib/listening-segments";
import {
  buildDictationBlocks,
  buildKeywordClozeExercise,
  buildWordTileExercise,
  checkDictationBlocks,
  type DictationBlocksCheckResult,
  type KeywordClozeExercise,
} from "@/lib/listening-practice";
import { isInteractivePointerTarget } from "@/lib/shell-swipe";
import type { GlossaryMap } from "@/lib/word-lookup";
import { useI18n } from "./i18n-provider";

const MODES: ListeningPracticeMode[] = ["dictation", "word_tiles", "keyword_cloze", "blind"];

export function ListeningPractice({
  segment,
  allSegments,
  glossary,
  language,
  seed,
  mode,
  onModeChange,
  isHard,
  onToggleHard,
  onSolved,
  onMissed,
  allowBlind = true,
}: {
  segment: ListeningSegment;
  allSegments: ListeningSegment[];
  glossary?: GlossaryMap;
  language?: string;
  seed: string;
  mode: ListeningPracticeMode;
  onModeChange: (mode: ListeningPracticeMode) => void;
  isHard: boolean;
  onToggleHard: () => void;
  onSolved?: () => void;
  onMissed?: () => void;
  allowBlind?: boolean;
}) {
  const { t } = useI18n();
  const modes = allowBlind ? MODES : MODES.filter((item) => item !== "blind");
  const activeMode: ListeningPracticeMode = modes.includes(mode) ? mode : "dictation";
  const labels: Record<ListeningPracticeMode, string> = {
    word_tiles: t("practice.wordTiles"),
    keyword_cloze: t("practice.keyword"),
    dictation: t("practice.dictation"),
    blind: t("practice.blind"),
  };

  return (
    <div className="practice" onPointerDown={keepInteractivePointer}>
      <div className="practice-modes" role="group" aria-label={t("practice.modesLabel")}>
        {modes.map((item) => (
          <button
            key={item}
            type="button"
            className="practice-mode"
            aria-pressed={item === activeMode}
            onClick={() => onModeChange(item)}
          >
            {labels[item]}
          </button>
        ))}
      </div>
      {activeMode === "word_tiles" && (
        <WordTiles
          key={`${seed}:tiles`}
          segment={segment}
          language={language}
          seed={seed}
          onSolved={onSolved}
          onMissed={onMissed}
        />
      )}
      {activeMode === "keyword_cloze" && (
        <KeywordCloze
          key={`${seed}:cloze`}
          segment={segment}
          allSegments={allSegments}
          glossary={glossary}
          language={language}
          seed={seed}
          onSolved={onSolved}
          onMissed={onMissed}
        />
      )}
      {activeMode === "dictation" && (
        <Dictation
          key={`${seed}:dictation`}
          segment={segment}
          glossary={glossary}
          language={language}
          onSolved={onSolved}
          onMissed={onMissed}
        />
      )}
      {activeMode === "blind" && <p className="practice-hint">{t("practice.blindHint")}</p>}
      <div className="practice-tools">
        <button type="button" className="practice-chip" aria-pressed={isHard} onClick={onToggleHard}>
          {isHard ? t("practice.markedHard") : t("practice.markHard")}
        </button>
      </div>
    </div>
  );
}

function keepInteractivePointer(event: PointerEvent<HTMLElement>) {
  if (isInteractivePointerTarget(event.target)) event.stopPropagation();
}

function WordTiles({
  segment,
  language,
  seed,
  onSolved,
  onMissed,
}: {
  segment: ListeningSegment;
  language?: string;
  seed: string;
  onSolved?: () => void;
  onMissed?: () => void;
}) {
  const { t } = useI18n();
  const exercise = useMemo(() => buildWordTileExercise(segment, language, seed), [language, seed, segment]);
  const [placed, setPlaced] = useState<string[]>([]);
  const [status, setStatus] = useState<"idle" | "right" | "miss">("idle");
  const textById = useMemo(() => new Map(exercise.tiles.map((tile) => [tile.id, tile.text])), [exercise.tiles]);

  if (exercise.answer.length === 0) return <p className="practice-hint">{t("practice.blindHint")}</p>;

  const place = (id: string) => {
    if (status === "right" || placed.includes(id)) return;
    const next = [...placed, id];
    setPlaced(next);
    if (next.length < exercise.answer.length) {
      setStatus("idle");
      return;
    }
    const ok = next.every((tileId, index) => textById.get(tileId) === exercise.answer[index]);
    if (ok) {
      setStatus("right");
      onSolved?.();
      return;
    }
    setStatus("miss");
    onMissed?.();
  };

  const unplace = (id: string) => {
    if (status === "right") return;
    setPlaced((current) => current.filter((tileId) => tileId !== id));
    setStatus("idle");
  };

  const reset = () => {
    setPlaced([]);
    setStatus("idle");
  };

  return (
    <div className="practice-tiles">
      <div className={`practice-tray ${status}`} aria-live="polite">
        {exercise.layout.map((part, layoutIndex) => {
          if (part.kind === "punct") {
            return (
              <span key={`punct-${layoutIndex}`} className="practice-punct">
                {part.text}
              </span>
            );
          }
          const id = placed[part.slotIndex];
          if (id) {
            return (
              <button
                key={id}
                type="button"
                className="practice-tile placed"
                onClick={() => unplace(id)}
                disabled={status === "right"}
              >
                {textById.get(id)}
              </button>
            );
          }
          const active = status !== "right" && part.slotIndex === placed.length;
          return <span key={`slot-${part.slotIndex}`} className={active ? "practice-slot active" : "practice-slot"} aria-hidden="true" />;
        })}
      </div>
      <div className="practice-bank">
        {exercise.tiles.map((tile) => {
          const used = placed.includes(tile.id);
          return (
            <button key={tile.id} type="button" className="practice-tile" disabled={used || status === "right"} onClick={() => place(tile.id)}>
              {tile.text}
            </button>
          );
        })}
      </div>
      {status === "right" && <p className="practice-status">{t("practice.correct")}</p>}
      {status === "miss" && (
        <button type="button" className="mini-action" onClick={reset}>
          {t("practice.tryAgain")}
        </button>
      )}
    </div>
  );
}

function KeywordCloze({
  segment,
  allSegments,
  glossary,
  language,
  seed,
  onSolved,
  onMissed,
}: {
  segment: ListeningSegment;
  allSegments: ListeningSegment[];
  glossary?: GlossaryMap;
  language?: string;
  seed: string;
  onSolved?: () => void;
  onMissed?: () => void;
}) {
  const { locale, translationLocale, t } = useI18n();
  const exercise = useMemo(
    () =>
      buildKeywordClozeExercise({
        segment,
        allSegments,
        glossary,
        locale,
        translationLocale,
        language,
        seed,
      }),
    [allSegments, glossary, language, locale, seed, segment, translationLocale],
  );
  if (!exercise) {
    return (
      <div className="practice-tiles">
        <p className="practice-hint">{t("practice.clozeEmpty")}</p>
        <WordTiles segment={segment} language={language} seed={seed} onSolved={onSolved} onMissed={onMissed} />
      </div>
    );
  }
  return <ClozeChoices exercise={exercise} onSolved={onSolved} onMissed={onMissed} />;
}

function ClozeChoices({
  exercise,
  onSolved,
  onMissed,
}: {
  exercise: KeywordClozeExercise;
  onSolved?: () => void;
  onMissed?: () => void;
}) {
  const { t } = useI18n();
  const [picked, setPicked] = useState<string | null>(null);
  const [missed, setMissed] = useState<string[]>([]);
  const [revealed, setRevealed] = useState(false);
  const right = picked === exercise.target;
  const filled = right || revealed;

  const choose = (choice: string) => {
    if (right || revealed || missed.includes(choice)) return;
    setPicked(choice);
    if (choice === exercise.target) {
      onSolved?.();
      return;
    }
    setMissed((current) => (current.includes(choice) ? current : [...current, choice]));
    onMissed?.();
  };

  const retry = () => {
    setPicked(null);
    setMissed([]);
    setRevealed(false);
  };

  return (
    <div className="practice-cloze-block">
      <p className="practice-cloze">
        <span>{exercise.prefix}</span>
        {filled ? (
          <span className="practice-blank right">{exercise.target}</span>
        ) : (
          <span className="practice-blank" role="img" aria-label={t("practice.clozeBlank")}>
            {"\u00A0"}
          </span>
        )}
        <span>{exercise.suffix}</span>
      </p>
      {exercise.tip && <p className="practice-tip">{exercise.tip}</p>}
      <div className="practice-choices">
        {exercise.choices.map((choice, index) => {
          const isRight = (right || revealed) && choice === exercise.target;
          const isMiss = missed.includes(choice) && !isRight;
          const className = ["practice-choice", isRight ? "right" : "", isMiss ? "missed" : ""].filter(Boolean).join(" ");
          return (
            <button
              key={`${choice}:${index}`}
              type="button"
              className={className}
              disabled={right || revealed}
              onClick={() => choose(choice)}
            >
              {choice}
            </button>
          );
        })}
      </div>
      {missed.length > 0 && !right && !revealed && (
        <div className="practice-row">
          <button type="button" className="mini-action" onClick={() => setRevealed(true)}>
            {t("practice.reveal")}
          </button>
          <button type="button" className="mini-action" onClick={retry}>
            {t("practice.tryAgain")}
          </button>
        </div>
      )}
      {right && <p className="practice-status">{t("practice.correct")}</p>}
    </div>
  );
}

function Dictation({
  segment,
  glossary,
  language,
  onSolved,
  onMissed,
}: {
  segment: ListeningSegment;
  glossary?: GlossaryMap;
  language?: string;
  onSolved?: () => void;
  onMissed?: () => void;
}) {
  const { t } = useI18n();
  const blocks = useMemo(() => buildDictationBlocks(segment, glossary, language), [glossary, language, segment]);
  const spaceDelimited = useMemo(() => /\s/u.test(segment.line.normalize("NFKC")), [segment.line]);
  const [inputs, setInputs] = useState<string[]>(() => blocks.map(() => ""));
  const [result, setResult] = useState<DictationBlocksCheckResult | null>(null);
  const solvedRef = useRef(false);
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  const focusBlock = (index: number) => {
    inputRefs.current[index]?.focus();
  };

  const submit = () => {
    if (blocks.length === 0) return;
    const values = blocks.map((_, index) => inputs[index] ?? "");
    if (values.every((value) => value.trim() === "")) return;
    const next = checkDictationBlocks(values, blocks);
    setResult(next);
    if (next.ok) {
      if (!solvedRef.current) {
        solvedRef.current = true;
        onSolved?.();
      }
      return;
    }
    onMissed?.();
  };

  const clearMissed = () => {
    setInputs((current) => blocks.map((_, index) => (result?.blocks[index]?.matched ? (current[index] ?? "") : "")));
    setResult((current) => {
      if (!current) return current;
      return {
        ok: false,
        blocks: current.blocks.map((block) => (block.matched ? block : { ...block, input: "" })),
      };
    });
  };

  const retry = () => {
    setInputs(blocks.map(() => ""));
    setResult(null);
    focusBlock(0);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>, index: number) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (index < blocks.length - 1) focusBlock(index + 1);
      else submit();
      return;
    }
    const singleWord = !/\s/u.test(blocks[index]?.expected ?? "");
    if (event.key === " " && spaceDelimited && singleWord && event.currentTarget.value.trim() !== "" && index < blocks.length - 1) {
      event.preventDefault();
      focusBlock(index + 1);
      return;
    }
    if (event.key === "Backspace" && event.currentTarget.value === "" && index > 0) {
      event.preventDefault();
      focusBlock(index - 1);
    }
  };

  if (blocks.length === 0) return <p className="practice-hint">{t("practice.blindHint")}</p>;

  const missed = result !== null && !result.ok;

  return (
    <div className="practice-dictation-block">
      <div className="practice-blocks" role="group" aria-label={t("practice.dictationPlaceholder")}>
        {blocks.map((block, index) => {
          const value = inputs[index] ?? "";
          const graded = result?.blocks[index];
          const className = ["practice-block", graded?.matched ? "hit" : "", graded && !graded.matched ? "miss" : ""]
            .filter(Boolean)
            .join(" ");
          return (
            <input
              key={block.id}
              ref={(node) => {
                inputRefs.current[index] = node;
              }}
              className={className}
              value={value}
              size={Math.max(1, Array.from(value).length)}
              enterKeyHint={index === blocks.length - 1 ? "done" : "next"}
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              aria-label={t("practice.dictationPlaceholder")}
              aria-invalid={graded ? !graded.matched : undefined}
              readOnly={graded?.matched === true}
              onChange={(event) => {
                const nextValue = event.target.value;
                setInputs((current) => {
                  const next = blocks.map((_, item) => current[item] ?? "");
                  next[index] = nextValue;
                  return next;
                });
              }}
              onKeyDown={(event) => onKeyDown(event, index)}
            />
          );
        })}
      </div>
      <div className="practice-row">
        <button type="button" className="mini-action solid" onClick={submit}>
          {t("practice.check")}
        </button>
        {missed && (
          <button type="button" className="mini-action" onClick={clearMissed}>
            {t("practice.clear")}
          </button>
        )}
        {missed && (
          <button type="button" className="mini-action" onClick={retry}>
            {t("practice.tryAgain")}
          </button>
        )}
      </div>
      {result?.ok && <p className="practice-status">{t("practice.correct")}</p>}
    </div>
  );
}

export function ShadowControl() {
  const { t } = useI18n();
  const [supported, setSupported] = useState(false);
  const [recording, setRecording] = useState(false);
  const [mineUrl, setMineUrl] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const urlRef = useRef<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startingRef = useRef(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSupported(typeof MediaRecorder !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function");
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    return () => {
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.onstop = null;
        recorder.stop();
      }
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    };
  }, []);

  if (!supported) return null;

  const stopTracks = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  };

  const toggle = async () => {
    if (recording && recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }
    if (startingRef.current || recording) return;
    startingRef.current = true;
    setDenied(false);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        stopTracks();
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        const url = URL.createObjectURL(blob);
        urlRef.current = url;
        setMineUrl(url);
        const audio = audioRef.current;
        if (audio) {
          audio.src = url;
          void audio.play().catch(() => undefined);
        }
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      stopTracks();
      setRecording(false);
      setDenied(true);
    } finally {
      startingRef.current = false;
    }
  };

  const playMine = () => {
    const audio = audioRef.current;
    if (!audio || !mineUrl) return;
    audio.src = mineUrl;
    audio.currentTime = 0;
    void audio.play().catch(() => undefined);
  };

  return (
    <div className="listening-shadow">
      <div className="listening-pair">
        <button
          type="button"
          className={recording ? "secondary-action recording" : "secondary-action"}
          aria-pressed={recording}
          onClick={() => void toggle()}
        >
          {recording && <span className="practice-rec" aria-hidden="true" />}
          {recording ? t("practice.shadowStop") : t("practice.shadow")}
        </button>
        <button type="button" className="secondary-action" onClick={playMine} disabled={!mineUrl || recording}>
          {t("practice.playMine")}
        </button>
      </div>
      {denied && <p className="practice-note">{t("practice.micDenied")}</p>}
      <audio ref={audioRef} className="practice-mine-audio" preload="auto" aria-hidden="true" />
    </div>
  );
}
