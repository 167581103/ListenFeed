"use client";

import { useEffect, useState } from "react";
import { loadCardTemplate, type CardTemplate } from "@/lib/card-template";
import type { CardInstance } from "@/lib/card-instance";
import { useI18n } from "./i18n-provider";
import { ChoiceTemplate } from "./templates/choice-template";
import { CompositeTemplate, type TranscriptStageState } from "./templates/composite/composite-template";
import { ReadTemplate } from "./templates/read-template";

export function CardStage({
  card,
  progress,
  transcriptViewOpen,
  externalUnlocked,
  onTranscriptViewChange,
  onTranscriptStateChange,
  onResetListening,
  onJumpToSentence,
  onPlaySentence,
  onReplayFull,
}: {
  card: CardInstance;
  progress: number;
  transcriptViewOpen?: boolean;
  externalUnlocked?: boolean;
  onTranscriptViewChange?: (open: boolean) => void;
  onTranscriptStateChange?: (state: TranscriptStageState) => void;
  onResetListening?: () => void;
  onJumpToSentence?: (sentenceIndex: number) => void;
  onPlaySentence?: (sentenceIndex: number) => void;
  onReplayFull?: () => void;
}) {
  const { t, formatError } = useI18n();
  const requestKey = `${card.templateId}@${card.templateVersion}`;
  const [loaded, setLoaded] = useState<{ key: string; template: CardTemplate } | null>(null);
  const [failed, setFailed] = useState<{ key: string; error: unknown } | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadCardTemplate(card.templateId, card.templateVersion)
      .then((next) => {
        if (!cancelled) setLoaded({ key: requestKey, template: next });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setFailed({
            key: requestKey,
            error: err,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [card.templateId, card.templateVersion, requestKey]);

  const template = loaded?.key === requestKey ? loaded.template : null;
  const error = failed?.key === requestKey ? failed.error : null;

  useEffect(() => {
    if (template?.renderer === "read") {
      onTranscriptStateChange?.({
        canToggleView: false,
        transcriptViewOpen: true,
        unlocked: true,
      });
    }
  }, [onTranscriptStateChange, template?.renderer]);

  if (error) return <p className="stage-status">{formatError(error, "card.templateLoadFailed")}</p>;
  if (!template) return <p className="stage-status">{t("card.templateLoading")}</p>;

  if (template.renderer === "choice") {
    return (
      <ChoiceTemplate
        template={template}
        data={card.data}
        transcript={card.transcript}
        progress={progress}
        transcriptViewOpen={transcriptViewOpen}
        externalUnlocked={externalUnlocked}
        onTranscriptStateChange={onTranscriptStateChange}
      />
    );
  }
  if (template.renderer === "read") {
    return <ReadTemplate template={template} data={card.data} />;
  }
  if (template.renderer === "composite") {
    return (
      <CompositeTemplate
        key={card.feedId}
        feedId={card.feedId}
        template={template}
        data={card.data}
        transcript={card.transcript}
        progress={progress}
        transcriptViewOpen={transcriptViewOpen}
        externalUnlocked={externalUnlocked}
        onTranscriptViewChange={onTranscriptViewChange}
        onTranscriptStateChange={onTranscriptStateChange}
        onResetListening={onResetListening}
        onJumpToSentence={onJumpToSentence}
        onPlaySentence={onPlaySentence}
        onReplayFull={onReplayFull}
      />
    );
  }
  return <p className="stage-status">{t("card.unknownTemplate", { renderer: String(template.renderer) })}</p>;
}
