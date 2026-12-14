"use client";

import { useState } from "react";
import { boundValue, type CardTemplate } from "@/lib/card-template";
import type { TranscriptLine } from "@/lib/feed-types";
import type { PresentationKind, RevealMode } from "@/lib/template-schemas";
import { useI18n } from "../../i18n-provider";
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

export function CompositeTemplate({
  template,
  data,
  transcript,
  progress,
  onJumpToSentence,
}: {
  template: CardTemplate;
  data: Record<string, unknown>;
  transcript: TranscriptLine[];
  progress: number;
  onJumpToSentence?: (sentenceIndex: number) => void;
}) {
  const { t } = useI18n();
  const title = String(boundValue(data, template.binds, "title") ?? "");
  const presentation = readPresentation(boundValue(data, template.binds, "presentation"));
  const tasks = readTasks(boundValue(data, template.binds, "tasks"));
  const lines = resolveTranscriptLines(presentation.blocks ?? [], transcript);
  const hasTasks = tasks.length > 0;
  const hasTranscript = lines.length > 0 || Boolean(presentation.notes);

  const [view, setView] = useState<StageView>(() => (hasTasks ? "task" : "transcript"));
  const [unlockedEarly, setUnlockedEarly] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [grades, setGrades] = useState<Record<string, boolean>>({});
  const [locks, setLocks] = useState<Record<string, true>>({});

  const stepIndex = tasks.length === 0 ? 0 : Math.min(step, tasks.length - 1);
  const task = tasks[stepIndex];
  const open = task ? isTaskOpen(task, progress) : false;
  if (task && open && locks[task.id] !== true) {
    setLocks({ ...locks, [task.id]: true });
  }
  const revealed = !task || open || locks[task.id] === true;
  const allDone = !hasTasks || tasks.every((item) => grades[item.id] !== undefined);
  const transcriptLocked = hasTasks && !allDone && !unlockedEarly;
  const grade = task ? grades[task.id] : undefined;
  const graded = grade !== undefined;
  const hasNext = stepIndex < tasks.length - 1;
  const focusIndex = task?.evidenceSentenceIndex;
  const showFocus = graded && grade === false && typeof focusIndex === "number" && focusIndex >= 0;
  const activeView: StageView = !hasTasks ? "transcript" : view;

  const toggleView = () => {
    setConfirmOpen(false);
    setView((current) => (current === "transcript" ? "task" : "transcript"));
  };

  return (
    <div className="template-composite">
      <div className="composite-header">
        <h2 className="question">{title}</h2>
        {hasTasks && hasTranscript && (
          <button
            type="button"
            className="composite-view-toggle"
            aria-pressed={activeView === "transcript"}
            onClick={toggleView}
          >
            {activeView === "transcript" ? t("composite.viewPractice") : t("composite.viewTranscript")}
          </button>
        )}
      </div>

      {presentation.summary && <p className="composite-summary">{presentation.summary}</p>}

      {activeView === "transcript" ? (
        <PresentationView
          presentation={presentation}
          lines={lines}
          locked={transcriptLocked}
          confirmOpen={confirmOpen}
          onRequestReveal={() => setConfirmOpen(true)}
          onConfirmReveal={() => {
            setUnlockedEarly(true);
            setConfirmOpen(false);
          }}
          onCancelReveal={() => setConfirmOpen(false)}
        />
      ) : (
        task && (
          <section className="composite-task" aria-label={t("composite.taskLabel")}>
            {tasks.length > 1 && (
              <p className="composite-step">{t("composite.step", { current: stepIndex + 1, total: tasks.length })}</p>
            )}
            {!revealed && <p className="composite-wait">{t("composite.listenFirst")}</p>}
            {revealed && (
              <TaskView
                key={task.id}
                task={task}
                onGraded={(correct) => {
                  setGrades((current) =>
                    current[task.id] !== undefined ? current : { ...current, [task.id]: correct },
                  );
                }}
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
            )}
          </section>
        )
      )}
    </div>
  );
}

function resolveTranscriptLines(blocks: PresentationBlock[], transcript: TranscriptLine[]): PresentationBlock[] {
  if (blocks.length > 0) return blocks;
  return transcript.map((item) => ({
    speaker: item.speaker || undefined,
    text: item.line,
    translation: item.translation,
    terms: item.terms ?? [],
  }));
}

function isTaskOpen(task: CompositeTask, progress: number): boolean {
  const mode = task.revealMode ?? (task.kind === "cloze" ? "before" : "at_ratio");
  if (mode === "before") return true;
  const ratio = typeof task.revealRatio === "number" ? task.revealRatio : 0.68;
  return progress >= (mode === "after" ? 0.98 : ratio);
}

function readPresentation(value: unknown): CompositePresentation {
  const row = asRecord(value) ?? {};
  const kind: PresentationKind = row.kind === "article" || row.kind === "dialogue" ? row.kind : "brief";
  return {
    kind,
    summary: typeof row.summary === "string" ? row.summary : undefined,
    blocks: Array.isArray(row.blocks) ? row.blocks.flatMap(readBlock) : [],
    notes: typeof row.notes === "string" ? row.notes : undefined,
  };
}

function readBlock(value: unknown): PresentationBlock[] {
  const row = asRecord(value);
  if (!row || typeof row.text !== "string" || row.text === "") return [];
  return [
    {
      speaker: typeof row.speaker === "string" ? row.speaker : undefined,
      text: row.text,
      translation: typeof row.translation === "string" ? row.translation : undefined,
      terms: Array.isArray(row.terms) ? row.terms.filter((term): term is string => typeof term === "string") : [],
    },
  ];
}

function readTasks(value: unknown): CompositeTask[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(readTask);
}

function readTask(value: unknown): CompositeTask[] {
  const row = asRecord(value);
  if (!row || typeof row.id !== "string" || row.id === "" || typeof row.prompt !== "string" || row.prompt === "") return [];
  const revealMode = isRevealMode(row.revealMode) ? row.revealMode : undefined;
  const revealRatio = typeof row.revealRatio === "number" ? row.revealRatio : undefined;
  const evidenceSentenceIndex = Number.isInteger(row.evidenceSentenceIndex) ? (row.evidenceSentenceIndex as number) : undefined;
  const base = {
    id: row.id,
    prompt: row.prompt,
    ...(revealMode ? { revealMode } : {}),
    ...(revealRatio !== undefined ? { revealRatio } : {}),
    ...(evidenceSentenceIndex !== undefined ? { evidenceSentenceIndex } : {}),
  };
  if (row.kind === "single_choice" && Array.isArray(row.options) && typeof row.answerId === "string") {
    const options = row.options.flatMap(readOption);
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

function readOption(value: unknown): ChoiceOption[] {
  const row = asRecord(value);
  if (!row || typeof row.id !== "string" || row.id === "" || typeof row.label !== "string" || row.label === "") return [];
  return [{ id: row.id, label: row.label }];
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
