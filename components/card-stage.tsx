"use client";

import { useEffect, useState } from "react";
import { loadCardTemplate, type CardTemplate } from "@/lib/card-template";
import type { CardInstance } from "@/lib/card-instance";
import { useI18n } from "./i18n-provider";
import { ChoiceTemplate } from "./templates/choice-template";
import { CompositeTemplate } from "./templates/composite/composite-template";
import { ReadTemplate } from "./templates/read-template";

export function CardStage({
  card,
  progress,
  onJumpToSentence,
}: {
  card: CardInstance;
  progress: number;
  onJumpToSentence?: (sentenceIndex: number) => void;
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

  if (error) return <p className="stage-status">{formatError(error, "card.templateLoadFailed")}</p>;
  if (!template) return <p className="stage-status">{t("card.templateLoading")}</p>;

  if (template.renderer === "choice") {
    return <ChoiceTemplate template={template} data={card.data} progress={progress} />;
  }
  if (template.renderer === "read") {
    return <ReadTemplate template={template} data={card.data} />;
  }
  if (template.renderer === "composite") {
    return (
      <CompositeTemplate
        template={template}
        data={card.data}
        transcript={card.transcript}
        progress={progress}
        onJumpToSentence={onJumpToSentence}
      />
    );
  }
  return <p className="stage-status">{t("card.unknownTemplate", { renderer: String(template.renderer) })}</p>;
}
