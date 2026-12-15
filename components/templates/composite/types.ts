import type { ReactNode } from "react";
import type { CompositeTaskAnswer } from "@/lib/practice-store";
import type { PresentationKind, RevealMode, TaskKind } from "@/lib/template-schemas";
import type { GlossaryMap, TextToken } from "@/lib/word-lookup";
import type { SelectedWord } from "../../tokenized-sentence";

export type { PresentationKind, RevealMode, TaskKind };

export type PresentationBlock = {
  speaker?: string;
  text: string;
  translation?: string;
  terms?: string[];
  tokens?: TextToken[];
};

export type CompositePresentation = {
  kind: PresentationKind;
  summary?: string;
  blocks?: PresentationBlock[];
  notes?: string;
};

export type ChoiceOption = {
  id: string;
  label: string;
};

export type ClozeTextSegment = {
  type: "text";
  value: string;
};

export type ClozeBlankSegment = {
  type: "blank";
  id: string;
  answer: string;
  choices: string[];
};

export type ClozeSegment = ClozeTextSegment | ClozeBlankSegment;

type TaskBase = {
  id: string;
  prompt: string;
  revealMode?: RevealMode;
  revealRatio?: number;
  evidenceSentenceIndex?: number;
};

export type SingleChoiceTask = TaskBase & {
  kind: "single_choice";
  options: ChoiceOption[];
  answerId: string;
};

export type ClozeTask = TaskBase & {
  kind: "cloze";
  segments: ClozeSegment[];
};

export type CompositeTask = SingleChoiceTask | ClozeTask;

export type CompositeData = {
  title: string;
  presentation: CompositePresentation;
  tasks?: CompositeTask[];
};

export type PresentationRendererProps = {
  presentation: CompositePresentation;
  lines: PresentationBlock[];
  locked: boolean;
  confirmOpen: boolean;
  glossary?: GlossaryMap;
  activeWordKey?: string | null;
  onSelectWord?: (selection: SelectedWord | null) => void;
  onRequestReveal: () => void;
  onConfirmReveal: () => void;
  onCancelReveal: () => void;
};

export type PresentationRenderer = (props: PresentationRendererProps) => ReactNode;

export type TaskRendererProps = {
  task: CompositeTask;
  savedAnswer?: CompositeTaskAnswer;
  graded: boolean;
  onAnswerChange: (answer: CompositeTaskAnswer) => void;
  onGraded: (correct: boolean) => void;
  onPlaySentence?: (sentenceIndex: number) => void;
};

export type TaskRenderer = (props: TaskRendererProps) => ReactNode;
