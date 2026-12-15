"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent } from "react";
import type { ListeningPracticeMode } from "@/lib/learning-store";
import type { ListeningSegment } from "@/lib/listening-segments";
import {
  buildKeywordClozeExercise,
  buildWordTileExercise,
  checkDictation,
  type DictationCheckResult,
  type KeywordClozeExercise,
} from "@/lib/listening-practice";
import { isInteractivePointerTarget } from "@/lib/shell-swipe";
import type { GlossaryMap } from "@/lib/word-lookup";
import { useI18n } from "./i18n-provider";

const MODES: ListeningPracticeMode[] = ["word_tiles", "keyword_cloze", "dictation", "blind"];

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
  onReplay,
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
  onReplay: () => void;
  onSolved?: () => void;
  onMissed?: () => void;
  allowBlind?: boolean;
}) {
  const { t } = useI18n();
  const modes = allowBlind ? MODES : MODES.filter((item) => item !== "blind");
  const activeMode: ListeningPracticeMode = modes.includes(mode) ? mode : "word_tiles";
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
      <div className="practice-tools">
        <button
          type="button"
          className="practice-chip"
          aria-pressed={isHard}
          onClick={onToggleHard}
        >
          {isHard ? t("practice.markedHard") : t("practice.markHard")}
        </button>
        <ShadowControl key={seed} />
        <button type="button" className="practice-chip" onClick={onReplay}>
          {t("listening.replay")}
        </button>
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
        {placed.map((id) => (
          <button key={id} type="button" className="practice-tile placed" onClick={() => unplace(id)} disabled={status === "right"}>
            {textById.get(id)}
          </button>
        ))}
        {exercise.punctuationSuffix && <span className="practice-punct">{exercise.punctuationSuffix}</span>}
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
  const blank = right || revealed ? exercise.target : "[ ___ ]";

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
        <span className={right || revealed ? "practice-blank right" : "practice-blank"}>{blank}</span>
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
  const [draft, setDraft] = useState("");
  const [result, setResult] = useState<DictationCheckResult | null>(null);
  const solvedRef = useRef(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (draft.trim() === "") return;
    const next = checkDictation(draft, segment, glossary, language);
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

  return (
    <div className="practice-dictation-block">
      <form className="practice-dictation" onSubmit={submit}>
        <input
          className="practice-input"
          value={draft}
          enterKeyHint="done"
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          placeholder={t("practice.dictationPlaceholder")}
          aria-label={t("practice.dictationPlaceholder")}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" className="mini-action solid">
          {t("practice.check")}
        </button>
      </form>
      {result && (
        <ul className="practice-diff" aria-live="polite">
          {result.matchedWords.map((word, index) => (
            <li key={`${word.text}:${index}`} className={word.matched ? "hit" : "miss"}>
              {word.text}
            </li>
          ))}
        </ul>
      )}
      {result?.ok && <p className="practice-status">{t("practice.correct")}</p>}
    </div>
  );
}

function ShadowControl() {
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
    <>
      <button type="button" className={recording ? "practice-chip recording" : "practice-chip"} aria-pressed={recording} onClick={() => void toggle()}>
        {recording && <span className="practice-rec" aria-hidden="true" />}
        {recording ? t("practice.shadowStop") : t("practice.shadow")}
      </button>
      {mineUrl && !recording && (
        <button type="button" className="practice-chip" onClick={playMine}>
          {t("practice.playMine")}
        </button>
      )}
      {denied && <span className="practice-note">{t("practice.micDenied")}</span>}
      <audio ref={audioRef} className="practice-mine-audio" preload="auto" aria-hidden="true" />
    </>
  );
}
