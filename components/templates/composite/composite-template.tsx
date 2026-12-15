"use client";

import { useEffect, useState } from "react";
import { boundValue, type CardTemplate } from "@/lib/card-template";
import type { TranscriptLine } from "@/lib/feed-types";
import { resolveLocalizedTerms, resolveLocalizedText, type Locale } from "@/lib/i18n";
import {
  clearPracticeState,
  loadPracticeState,
  savePracticeState,
  type CompositeTaskAnswer,
} from "@/lib/practice-store";
import type { PresentationKind, RevealMode } from "@/lib/template-schemas";
import type { GlossaryMap, TextToken } from "@/lib/word-lookup";
import { useI18n } from "../../i18n-provider";
import type { SelectedWord } from "../../tokenized-sentence";
import { PresentationView } from "./presentations";
import { TaskView } from "./tasks";
import type {
  ChoiceOption,
  ClozeSegment,
  CompositePresentation,
  CompositeTask,
  PresentationBlock,
} from "./types";

type StageView = "task" | "transcript";

export type TranscriptStageState = {
  canToggleView: boolean;
  transcriptViewOpen: boolean;
  unlocked: boolean;
};

export function CompositeTemplate({
  feedId,
  template,
  data,
  transcript,
  glossary,
  activeWordKey,
  progress,
  transcriptViewOpen,
  externalUnlocked,
  onSelectWord,
  onTranscriptViewChange,
  onTranscriptStateChange,
  onResetListening,
  onJumpToSentence,
  onPlaySentence,
  onReplayFull,
}: {
  feedId: string;
  template: CardTemplate;
  data: Record<string, unknown>;
  transcript: TranscriptLine[];
  glossary?: GlossaryMap;
  activeWordKey?: string | null;
  progress: number;
  transcriptViewOpen?: boolean;
  externalUnlocked?: boolean;
  onSelectWord?: (selection: SelectedWord | null) => void;
  onTranscriptViewChange?: (open: boolean) => void;
  onTranscriptStateChange?: (state: TranscriptStageState) => void;
  onResetListening?: () => void;
  onJumpToSentence?: (sentenceIndex: number) => void;
  onPlaySentence?: (sentenceIndex: number) => void;
  onReplayFull?: () => void;
}) {
  const { locale, translationLocale, t } = useI18n();
  const title = resolveLocalizedText(boundValue(data, template.binds, "title"), locale);
  const presentation = readPresentation(boundValue(data, template.binds, "presentation"), locale, translationLocale);
  const tasks = readTasks(boundValue(data, template.binds, "tasks"), locale);
  const lines = resolveTranscriptLines(presentation.blocks ?? [], transcript, locale, translationLocale);
  const hasTasks = tasks.length > 0;
  const hasTranscript = lines.length > 0 || Boolean(presentation.notes);

  const [initial] = useState(() => sanitizeSavedState(loadPracticeState(feedId), tasks));
  const [localView, setLocalView] = useState<StageView>("task");
  const [unlockedEarly, setUnlockedEarly] = useState(() => initial.unlockedEarly);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [step, setStep] = useState(() => initial.step);
  const [grades, setGrades] = useState<Record<string, boolean>>(() => initial.grades);
  const [answers, setAnswers] = useState<Record<string, CompositeTaskAnswer>>(() => initial.answers);
  const [locks, setLocks] = useState<Record<string, true>>(() => initial.locks);
  const [attempt, setAttempt] = useState(0);

  const stepIndex = tasks.length === 0 ? 0 : Math.min(step, tasks.length - 1);
  const task = tasks[stepIndex];
  const open = task ? isTaskOpen(task, progress) : false;
  if (task && open && locks[task.id] !== true) {
    setLocks({ ...locks, [task.id]: true });
  }

  const effectiveUnlockedEarly = unlockedEarly || Boolean(externalUnlocked);

  useEffect(() => {
    const hasProgress =
      stepIndex > 0 ||
      effectiveUnlockedEarly ||
      Object.keys(grades).length > 0 ||
      Object.keys(answers).length > 0 ||
      Object.keys(locks).length > 0;
    if (!hasProgress) return;
    savePracticeState(feedId, {
      step: stepIndex,
      grades,
      answers,
      locks,
      unlockedEarly: effectiveUnlockedEarly,
    });
  }, [answers, effectiveUnlockedEarly, feedId, grades, locks, stepIndex]);

  const revealed = !task || open || locks[task.id] === true || grades[task.id] !== undefined;
  const allDone = hasTasks && tasks.every((item) => grades[item.id] !== undefined);
  const hasAnyGraded = Object.keys(grades).length > 0;
  const unlocked = allDone || effectiveUnlockedEarly;
  const transcriptLocked = !unlocked;
  const grade = task ? grades[task.id] : undefined;
  const graded = grade !== undefined;
  const hasNext = stepIndex < tasks.length - 1;
  const focusIndex = task?.evidenceSentenceIndex;
  const showFocus = graded && grade === false && typeof focusIndex === "number" && focusIndex >= 0;

  const isControlled = transcriptViewOpen !== undefined;
  const activeView: StageView = !hasTranscript
    ? "task"
    : isControlled
      ? transcriptViewOpen
        ? "transcript"
        : "task"
      : localView;

  const setView = (next: StageView) => {
    setConfirmOpen(false);
    if (isControlled) {
      onTranscriptViewChange?.(next === "transcript");
    } else {
      setLocalView(next);
    }
  };

  useEffect(() => {
    onTranscriptStateChange?.({
      canToggleView: hasTranscript,
      transcriptViewOpen: activeView === "transcript",
      unlocked,
    });
  }, [activeView, hasTranscript, onTranscriptStateChange, unlocked]);

  const handleReplayAndPractice = () => {
    clearPracticeState(feedId);
    setConfirmOpen(false);
    setUnlockedEarly(false);
    setStep(0);
    setGrades({});
    setAnswers({});
    setLocks({});
    setView("task");
    setAttempt((current) => current + 1);
    onResetListening?.();
    onReplayFull?.();
  };

  return (
    <div className="template-composite">
      <div className="composite-header">
        <h2 className="question">{title}</h2>
      </div>

      {presentation.summary && <p className="composite-summary">{presentation.summary}</p>}

      {activeView === "transcript" ? (
        <div className="composite-transcript-wrap">
          <PresentationView
            presentation={presentation}
            lines={lines}
            locked={transcriptLocked}
            confirmOpen={confirmOpen}
            glossary={glossary}
            activeWordKey={activeWordKey}
            onSelectWord={onSelectWord}
            onRequestReveal={() => setConfirmOpen(true)}
            onConfirmReveal={() => {
              setUnlockedEarly(true);
              setConfirmOpen(false);
            }}
            onCancelReveal={() => setConfirmOpen(false)}
          />
          {hasTasks && (allDone || hasAnyGraded) && (
            <button type="button" className="secondary-action" onClick={handleReplayAndPractice}>
              {t("composite.replayAndPractice")}
            </button>
          )}
        </div>
      ) : (
        task && (
          <section className="composite-task" aria-label={t("composite.taskLabel")}>
            {tasks.length > 1 && (
              <div className="composite-steps" role="tablist" aria-label={t("composite.stepsNavLabel")}>
                {tasks.map((item, index) => {
                  const active = index === stepIndex;
                  const itemGrade = grades[item.id];
                  const state = itemGrade === true ? " right" : itemGrade === false ? " missed" : "";
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      aria-label={t("composite.stepLabel", { n: index + 1 })}
                      className={`composite-step-tab${active ? " active" : ""}${state}`}
                      onClick={() => setStep(index)}
                    >
                      <span>{index + 1}</span>
                      {itemGrade === true && <span className="composite-step-mark" aria-hidden="true">✓</span>}
                      {itemGrade === false && <span className="composite-step-mark" aria-hidden="true">×</span>}
                    </button>
                  );
                })}
              </div>
            )}
            {!revealed && <p className="composite-wait">{t("composite.listenFirst")}</p>}
            {revealed && (
              <TaskView
                key={`${task.id}:${attempt}`}
                task={task}
                savedAnswer={answers[task.id]}
                graded={graded}
                onAnswerChange={(answer) => {
                  setAnswers((current) => ({ ...current, [task.id]: answer }));
                }}
                onGraded={(correct) => {
                  setGrades((current) =>
                    current[task.id] !== undefined ? current : { ...current, [task.id]: correct },
                  );
                }}
                onPlaySentence={onPlaySentence}
              />
            )}
            {(showFocus || (graded && hasNext)) && (
              <div className="composite-actions">
                {showFocus && typeof focusIndex === "number" && (
                  <button
                    type="button"
                    className={hasNext ? "secondary-action" : "primary-action"}
                    onClick={() => onJumpToSentence?.(focusIndex)}
                  >
                    {t("composite.focusSentence", { n: focusIndex + 1 })}
                  </button>
                )}
                {graded && hasNext && (
                  <button type="button" className="primary-action" onClick={() => setStep(stepIndex + 1)}>
                    {t("composite.next")}
                  </button>
                )}
              </div>
            )}
            {allDone && (
              <div className="composite-done-row">
                <p className="composite-done">{t("composite.done")}</p>
                <div className="composite-done-actions">
                  <button type="button" className="primary-action" onClick={handleReplayAndPractice}>
                    {t("composite.replayAndPractice")}
                  </button>
                  {hasTranscript && (
                    <button
                      type="button"
                      className="secondary-action"
                      onClick={() => setView("transcript")}
                    >
                      {t("composite.viewTranscript")}
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>
        )
      )}
    </div>
  );
}

function sanitizeSavedState(
  saved: ReturnType<typeof loadPracticeState>,
  tasks: CompositeTask[],
): {
  step: number;
  grades: Record<string, boolean>;
  answers: Record<string, CompositeTaskAnswer>;
  locks: Record<string, true>;
  unlockedEarly: boolean;
} {
  if (!saved) {
    return { step: 0, grades: {}, answers: {}, locks: {}, unlockedEarly: false };
  }
  const validIds = new Set(tasks.map((item) => item.id));
  const grades: Record<string, boolean> = {};
  for (const [id, result] of Object.entries(saved.grades)) {
    if (validIds.has(id)) grades[id] = result;
  }
  const answers: Record<string, CompositeTaskAnswer> = {};
  for (const [id, answer] of Object.entries(saved.answers)) {
    if (validIds.has(id)) answers[id] = answer;
  }
  const locks: Record<string, true> = {};
  for (const [id, locked] of Object.entries(saved.locks)) {
    if (validIds.has(id) && locked) locks[id] = true;
  }
  const maxStep = Math.max(0, tasks.length - 1);
  return {
    step: Math.min(Math.max(0, saved.step), maxStep),
    grades,
    answers,
    locks,
    unlockedEarly: saved.unlockedEarly,
  };
}

function resolveTranscriptLines(
  blocks: PresentationBlock[],
  transcript: TranscriptLine[],
  locale: Locale,
  translationLocale: Locale,
): PresentationBlock[] {
  if (blocks.length > 0) {
    return blocks.map((block, index) => {
      if (block.tokens && block.tokens.length > 0) return block;
      const line = transcript[index];
      if (line && line.line === block.text && line.tokens && line.tokens.length > 0) {
        return { ...block, tokens: line.tokens };
      }
      return block;
    });
  }
  return transcript.map((item) => {
    const speaker = resolveLocalizedText(item.speaker, locale);
    const translation = resolveLocalizedText(item.translation, translationLocale);
    return {
      speaker: speaker || undefined,
      text: item.line,
      translation: translation || undefined,
      terms: resolveLocalizedTerms(item.terms, translationLocale),
      ...(item.tokens && item.tokens.length > 0 ? { tokens: item.tokens } : {}),
    };
  });
}

function isTaskOpen(task: CompositeTask, progress: number): boolean {
  const mode = task.revealMode ?? (task.kind === "cloze" ? "before" : "at_ratio");
  if (mode === "before") return true;
  const ratio = typeof task.revealRatio === "number" ? task.revealRatio : 0.68;
  return progress >= (mode === "after" ? 0.98 : ratio);
}

function readPresentation(value: unknown, locale: Locale, translationLocale: Locale): CompositePresentation {
  const row = asRecord(value) ?? {};
  const kind: PresentationKind = row.kind === "article" || row.kind === "dialogue" ? row.kind : "brief";
  const summary = resolveLocalizedText(row.summary, locale);
  const notes = resolveLocalizedText(row.notes, translationLocale);
  return {
    kind,
    summary: summary || undefined,
    blocks: Array.isArray(row.blocks) ? row.blocks.flatMap((block) => readBlock(block, locale, translationLocale)) : [],
    notes: notes || undefined,
  };
}

function readBlock(value: unknown, locale: Locale, translationLocale: Locale): PresentationBlock[] {
  const row = asRecord(value);
  if (!row || typeof row.text !== "string" || row.text === "") return [];
  const speaker = resolveLocalizedText(row.speaker, locale);
  const translation = resolveLocalizedText(row.translation, translationLocale);
  const tokens = Array.isArray(row.tokens) && row.tokens.length > 0 ? (row.tokens as TextToken[]) : undefined;
  return [
    {
      speaker: speaker || undefined,
      text: row.text,
      translation: translation || undefined,
      terms: resolveLocalizedTerms(row.terms, translationLocale),
      ...(tokens ? { tokens } : {}),
    },
  ];
}

function readTasks(value: unknown, locale: Locale): CompositeTask[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((task) => readTask(task, locale));
}

function readTask(value: unknown, locale: Locale): CompositeTask[] {
  const row = asRecord(value);
  const prompt = row ? resolveLocalizedText(row.prompt, locale) : "";
  if (!row || typeof row.id !== "string" || row.id === "" || prompt === "") return [];
  const revealMode = isRevealMode(row.revealMode) ? row.revealMode : undefined;
  const revealRatio = typeof row.revealRatio === "number" ? row.revealRatio : undefined;
  const evidenceSentenceIndex = Number.isInteger(row.evidenceSentenceIndex) ? (row.evidenceSentenceIndex as number) : undefined;
  const base = {
    id: row.id,
    prompt,
    ...(revealMode ? { revealMode } : {}),
    ...(revealRatio !== undefined ? { revealRatio } : {}),
    ...(evidenceSentenceIndex !== undefined ? { evidenceSentenceIndex } : {}),
  };
  if (row.kind === "single_choice" && Array.isArray(row.options) && typeof row.answerId === "string") {
    const options = row.options.flatMap((option) => readOption(option, locale));
    if (options.length === 0) return [];
    return [{ ...base, kind: "single_choice", options, answerId: row.answerId }];
  }
  if (row.kind === "cloze" && Array.isArray(row.segments)) {
    const segments = row.segments.flatMap(readSegment);
    if (segments.length === 0) return [];
    return [{ ...base, kind: "cloze", segments }];
  }
  return [];
}

function readOption(value: unknown, locale: Locale): ChoiceOption[] {
  const row = asRecord(value);
  const label = row ? resolveLocalizedText(row.label, locale) : "";
  if (!row || typeof row.id !== "string" || row.id === "" || label === "") return [];
  return [{ id: row.id, label }];
}

function readSegment(value: unknown): ClozeSegment[] {
  const row = asRecord(value);
  if (!row) return [];
  if (row.type === "text" && typeof row.value === "string") return [{ type: "text", value: row.value }];
  if (row.type !== "blank" || typeof row.id !== "string" || row.id === "" || typeof row.answer !== "string") return [];
  const choices = Array.isArray(row.choices) ? row.choices.filter((choice): choice is string => typeof choice === "string" && choice !== "") : [];
  return [{ type: "blank", id: row.id, answer: row.answer, choices }];
}

function isRevealMode(value: unknown): value is RevealMode {
  return value === "before" || value === "at_ratio" || value === "after";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}
