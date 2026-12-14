"use client";

import { useState, type ReactNode } from "react";
import type { MessageKey } from "@/lib/i18n";
import { useI18n } from "../../i18n-provider";
import type {
  ClozeBlankSegment,
  ClozeTask,
  SingleChoiceTask,
  TaskKind,
  TaskRenderer,
  TaskRendererProps,
} from "./types";

const SingleChoiceTaskView: TaskRenderer = ({ task, savedAnswer, graded, onAnswerChange, onGraded }) => {
  if (task.kind !== "single_choice") return null;
  const choice = savedAnswer?.kind === "single_choice" ? savedAnswer.choice : null;
  return (
    <SingleChoiceBody
      task={task}
      choice={choice}
      graded={graded}
      onChoose={(id) => {
        onAnswerChange({ kind: "single_choice", choice: id });
        onGraded(id === task.answerId);
      }}
    />
  );
};

function SingleChoiceBody({
  task,
  choice,
  graded,
  onChoose,
}: {
  task: SingleChoiceTask;
  choice: string | null;
  graded: boolean;
  onChoose: (id: string) => void;
}) {
  const answered = graded || choice !== null;
  return (
    <div className="composite-choice">
      <p className="composite-prompt">{task.prompt}</p>
      <ul className="options revealed">
        {task.options.map((option) => {
          const isAnswer = option.id === task.answerId;
          const state = !answered ? "" : isAnswer ? " right" : option.id === choice ? " missed" : " dim";
          return (
            <li key={option.id}>
              <button
                type="button"
                className={`option${state}`}
                disabled={answered}
                onClick={() => onChoose(option.id)}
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

const ClozeTaskView: TaskRenderer = ({
  task,
  savedAnswer,
  graded,
  onAnswerChange,
  onGraded,
  onPlaySentence,
}) => {
  if (task.kind !== "cloze") return null;
  const picks = savedAnswer?.kind === "cloze" ? savedAnswer.picks : {};
  return (
    <ClozeBody
      task={task}
      picks={picks}
      submitted={graded}
      onPicksChange={(nextPicks) => onAnswerChange({ kind: "cloze", picks: nextPicks })}
      onGraded={onGraded}
      onPlaySentence={onPlaySentence}
    />
  );
};

function ClozeBody({
  task,
  picks,
  submitted,
  onPicksChange,
  onGraded,
  onPlaySentence,
}: {
  task: ClozeTask;
  picks: Record<string, string>;
  submitted: boolean;
  onPicksChange: (nextPicks: Record<string, string>) => void;
  onGraded: (correct: boolean) => void;
  onPlaySentence?: (sentenceIndex: number) => void;
}) {
  const { t } = useI18n();
  const blanks = task.segments.filter((segment): segment is ClozeBlankSegment => segment.type === "blank");
  const [currentId, setCurrentId] = useState(
    () => blanks.find((blank) => !picks[blank.id])?.id ?? blanks[0]?.id ?? "",
  );
  const current = blanks.find((blank) => blank.id === currentId) ?? blanks[0];
  const filled = blanks.length > 0 && blanks.every((blank) => picks[blank.id] !== undefined && picks[blank.id] !== "");
  const sentenceIndex =
    typeof task.evidenceSentenceIndex === "number" && task.evidenceSentenceIndex >= 0
      ? task.evidenceSentenceIndex
      : null;

  const choose = (choice: string) => {
    if (!current || submitted) return;
    const nextPicks = { ...picks, [current.id]: choice };
    onPicksChange(nextPicks);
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
    onGraded(correct);
  };

  const line = clozeLine(task, picks, submitted, current?.id, setCurrentId, t);

  return (
    <div className="composite-cloze">
      <p className="composite-prompt">{task.prompt}</p>
      <div className="composite-cloze-line">
        {line}
        {sentenceIndex !== null && onPlaySentence && (
          <button
            type="button"
            className="cloze-play"
            aria-label={t("composite.playSentence", { n: sentenceIndex + 1 })}
            onClick={() => onPlaySentence(sentenceIndex)}
          >
            <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
              <path d="M8 5v14l11-7z" />
            </svg>
          </button>
        )}
      </div>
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

export function TaskView(props: TaskRendererProps) {
  const Renderer = TASK_RENDERERS[props.task.kind];
  if (!Renderer) return null;
  return <Renderer {...props} />;
}
