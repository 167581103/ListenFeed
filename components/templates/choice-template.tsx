"use client";

import { useEffect, useMemo, useState } from "react";
import { boundValue, type CardTemplate } from "@/lib/card-template";
import type { TranscriptLine } from "@/lib/feed-types";
import { resolveLocalizedTerms, resolveLocalizedText } from "@/lib/i18n";
import { useI18n } from "../i18n-provider";
import type { TranscriptStageState } from "./composite/composite-template";
import { PresentationView } from "./composite/presentations";
import type { PresentationBlock } from "./composite/types";

type Option = { id: string; label: string };

export function ChoiceTemplate({
  template,
  data,
  transcript,
  progress,
  transcriptViewOpen,
  externalUnlocked,
  onTranscriptStateChange,
}: {
  template: CardTemplate;
  data: Record<string, unknown>;
  transcript: TranscriptLine[];
  progress: number;
  transcriptViewOpen?: boolean;
  externalUnlocked?: boolean;
  onTranscriptStateChange?: (state: TranscriptStageState) => void;
}) {
  const { locale, translationLocale } = useI18n();
  const title = String(boundValue(data, template.binds, "title") ?? "");
  const options = (boundValue(data, template.binds, "options") as Option[] | undefined) ?? [];
  const answerId = String(boundValue(data, template.binds, "answerId") ?? "");
  const revealRatio = Number(boundValue(data, template.binds, "revealRatio") ?? 0.68);
  const revealed = progress >= revealRatio;
  const [choice, setChoice] = useState<string | null>(null);
  const [unlockedEarly, setUnlockedEarly] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const lines = useMemo<PresentationBlock[]>(
    () =>
      transcript.map((item) => {
        const speaker = resolveLocalizedText(item.speaker, locale);
        const translation = resolveLocalizedText(item.translation, translationLocale);
        return {
          speaker: speaker || undefined,
          text: item.line,
          translation: translation || undefined,
          terms: resolveLocalizedTerms(item.terms, translationLocale),
        };
      }),
    [locale, transcript, translationLocale],
  );

  const hasTranscript = lines.length > 0;
  const answered = choice !== null;
  const unlocked = answered || unlockedEarly || Boolean(externalUnlocked);
  const showingTranscript = Boolean(transcriptViewOpen) && hasTranscript;

  useEffect(() => {
    onTranscriptStateChange?.({
      canToggleView: hasTranscript,
      transcriptViewOpen: showingTranscript,
      unlocked,
    });
  }, [hasTranscript, onTranscriptStateChange, showingTranscript, unlocked]);

  return (
    <div className="template-choice">
      <h2 className="question">{title}</h2>
      {showingTranscript ? (
        <PresentationView
          presentation={{ kind: "brief", blocks: lines }}
          lines={lines}
          locked={!unlocked}
          confirmOpen={confirmOpen}
          onRequestReveal={() => setConfirmOpen(true)}
          onConfirmReveal={() => {
            setUnlockedEarly(true);
            setConfirmOpen(false);
          }}
          onCancelReveal={() => setConfirmOpen(false)}
        />
      ) : (
        <ul className={`options${revealed ? " revealed" : ""}`}>
          {options.map((option, index) => {
            const isAnswer = option.id === answerId;
            const state = !answered ? "" : isAnswer ? " right" : option.id === choice ? " missed" : " dim";
            return (
              <li key={option.id} style={{ transitionDelay: `${index * 70}ms` }}>
                <button
                  type="button"
                  className={`option${state}`}
                  disabled={!revealed || answered}
                  onClick={() => setChoice(option.id)}
                >
                  {option.label}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
