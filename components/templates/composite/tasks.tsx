"use client";

import { useState, type ReactNode } from "react";
import type { MessageKey } from "@/lib/i18n";
import { useI18n } from "../../i18n-provider";
import type { ClozeBlankSegment, ClozeTask, CompositeTask, SingleChoiceTask, TaskKind, TaskRenderer } from "./types";

const SingleChoiceTaskView: TaskRenderer = ({ task, onGraded }) => {
  const [choice, setChoice] = useState<string | null>(null);
  if (task.kind !== "single_choice") return null;
  return <SingleChoiceBody task={task} choice={choice} onChoose={setChoice} onGraded={onGraded} />;
};

function SingleChoiceBody({
  task,
  choice,
  onChoose,
  onGraded,
}: {
  task: SingleChoiceTask;
  choice: string | null;
  onChoose: (id: string) => void;
  onGraded: (correct: boolean) => void;
}) {
  return (
    <div className="composite-choice">
      <p className="composite-prompt">{task.prompt}</p>
      <ul className="options revealed">
        {task.options.map((option) => {
          const answered = choice !== null;
          const isAnswer = option.id === task.answerId;
          const state = !answered ? "" : isAnswer ? " right" : option.id === choice ? " missed" : " dim";
          return (
            <li key={option.id}>
              <button
                type="button"
                className={`option${state}`}
                disabled={answered}
                onClick={() => {
                  onChoose(option.id);
                  onGraded(option.id === task.answerId);
                }}
              >
                {option.label}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const ClozeTaskView: TaskRenderer = ({ task, onGraded }) => {
  if (task.kind !== "cloze") return null;
  return <ClozeBody task={task} onGraded={onGraded} />;
};

function ClozeBody({ task, onGraded }: { task: ClozeTask; onGraded: (correct: boolean) => void }) {
  const { t } = useI18n();
  const blanks = task.segments.filter((segment): segment is ClozeBlankSegment => segment.type === "blank");
  const [currentId, setCurrentId] = useState(blanks[0]?.id ?? "");
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState(false);
  const current = blanks.find((blank) => blank.id === currentId) ?? blanks[0];
  const filled = blanks.length > 0 && blanks.every((blank) => picks[blank.id] !== undefined && picks[blank.id] !== "");

  const choose = (choice: string) => {
    if (!current || submitted) return;
    const nextPicks = { ...picks, [current.id]: choice };
    setPicks(nextPicks);
    const start = Math.max(0, blanks.findIndex((blank) => blank.id === current.id));
    for (let offset = 1; offset <= blanks.length; offset += 1) {
      const blank = blanks[(start + offset) % blanks.length];
      if (!nextPicks[blank.id]) {
        setCurrentId(blank.id);
        return;
      }
    }
  };

  const submit = () => {
    if (!filled || submitted) return;
    const correct = blanks.every((blank) => picks[blank.id] === blank.answer);
    setSubmitted(true);
    onGraded(correct);
  };

  const line = clozeLine(task, picks, submitted, current?.id, setCurrentId, t);

  return (
    <div className="composite-cloze">
      <p className="composite-prompt">{task.prompt}</p>
      <div className="composite-cloze-line">{line}</div>
      {!submitted && current && (
        <ul className="cloze-choices">
          {current.choices.map((choice) => (
            <li key={choice}>
              <button
                type="button"
                className={`cloze-choice${picks[current.id] === choice ? " selected" : ""}`}
                onClick={() => choose(choice)}
              >
                {choice}
              </button>
            </li>
          ))}
        </ul>
      )}
      {!submitted && filled && (
        <button type="button" className="primary-action" onClick={submit}>
          {t("composite.submit")}
        </button>
      )}
    </div>
  );
}

function clozeLine(
  task: ClozeTask,
  picks: Record<string, string>,
  submitted: boolean,
  currentId: string | undefined,
  onSelect: (id: string) => void,
  t: (key: MessageKey, params?: { n: number }) => string,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  let blankNumber = 0;
  for (const [index, segment] of task.segments.entries()) {
    if (segment.type === "text") {
      nodes.push(<span key={`text-${index}`}>{segment.value}</span>);
      continue;
    }
    blankNumber += 1;
    const picked = picks[segment.id] ?? "";
    const active = !submitted && currentId === segment.id;
    const right = submitted && picked === segment.answer;
    const wrong = submitted && picked !== segment.answer;
    const state = `${active ? " active" : ""}${right ? " right" : ""}${wrong ? " missed" : ""}`;
    nodes.push(
      <span key={segment.id} className="cloze-result">
        <button
          type="button"
          className={`cloze-blank${state}`}
          aria-label={t("composite.blank", { n: blankNumber })}
          aria-pressed={active}
          disabled={submitted}
          onClick={() => onSelect(segment.id)}
        >
          {picked || "\u00a0"}
        </button>
        {wrong && <span className="cloze-answer">{segment.answer}</span>}
      </span>,
    );
  }
  return nodes;
}

export const TASK_RENDERERS: Record<TaskKind, TaskRenderer> = {
  single_choice: SingleChoiceTaskView,
  cloze: ClozeTaskView,
};

export function TaskView({ task, onGraded }: { task: CompositeTask; onGraded: (correct: boolean) => void }) {
  const Renderer = TASK_RENDERERS[task.kind];
  if (!Renderer) return null;
  return <Renderer task={task} onGraded={onGraded} />;
}
