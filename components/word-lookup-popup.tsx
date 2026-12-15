"use client";

import { useEffect, type PointerEvent } from "react";
import { resolveLocalizedText, type Locale } from "@/lib/i18n";
import {
  buildConjugations,
  orderConjugations,
  orderSenses,
  resolveExternalDictionary,
  resolveFormLabel,
  resolvePosLabel,
} from "@/lib/word-lookup";
import { useI18n } from "./i18n-provider";
import type { SelectedWord } from "./tokenized-sentence";

export function WordLookupPopup({
  selection,
  language,
  translationLocaleOverride,
  onClose,
}: {
  selection: SelectedWord | null;
  language?: string;
  translationLocaleOverride?: Locale;
  onClose: () => void;
}) {
  const { translationLocale: contextTranslationLocale, t } = useI18n();
  const displayLocale = translationLocaleOverride ?? contextTranslationLocale;

  useEffect(() => {
    if (!selection) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, selection]);

  if (!selection) return null;

  const { token, entry } = selection;
  const conjugations = orderConjugations(buildConjugations(entry), token.formId);
  const rankedSenses = orderSenses(entry.senses, token.senseIndex ?? 0);
  const dict = resolveExternalDictionary(entry.lemma, language, displayLocale);

  const stopShellSwipe = (event: PointerEvent<HTMLElement>) => {
    event.stopPropagation();
  };

  return (
    <div className="word-lookup-layer" onPointerDown={stopShellSwipe}>
      <button
        type="button"
        className="word-lookup-scrim"
        aria-label={t("wordLookup.close")}
        onClick={onClose}
      />
      <div
        className="word-lookup-dialog"
        role="dialog"
        aria-modal="false"
        aria-label={t("wordLookup.dialogLabel")}
      >
        <div className="word-lookup-head">
          <div className="word-lookup-head-main">
            <span className="word-lookup-lemma">{entry.lemma}</span>
            {entry.reading && entry.reading !== entry.lemma && (
              <span className="word-lookup-reading">{entry.reading}</span>
            )}
            <span className="word-lookup-pos">{resolvePosLabel(entry.pos, displayLocale)}</span>
          </div>
          <button
            type="button"
            className="word-lookup-close"
            aria-label={t("wordLookup.close")}
            onClick={onClose}
          >
            ×
          </button>
        </div>

        {conjugations.length > 0 && (
          <div
            className="word-lookup-forms"
            role="list"
            aria-label={t("wordLookup.conjugationsLabel")}
            onPointerDown={stopShellSwipe}
          >
            {conjugations.map((tag, index) => {
              const active = index === 0 && tag.id === token.formId;
              return (
                <div
                  key={tag.id}
                  role="listitem"
                  className={active ? "word-lookup-form active" : "word-lookup-form"}
                >
                  <span className="word-lookup-form-label">
                    {resolveFormLabel(tag.id, entry.pos, displayLocale)}
                  </span>
                  <span className="word-lookup-form-surface">
                    {active ? token.text : tag.surface}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        <ol className="word-lookup-senses" aria-label={t("wordLookup.sensesLabel")}>
          {rankedSenses.map((item, displayIndex) => (
            <li
              key={item.originalIndex}
              className={item.isActive ? "word-lookup-sense active" : "word-lookup-sense"}
            >
              <span className="word-lookup-sense-index">{displayIndex + 1}</span>
              <span className="word-lookup-sense-text">
                {resolveLocalizedText(item.sense, displayLocale)}
              </span>
            </li>
          ))}
        </ol>

        <div className="word-lookup-foot">
          <a
            className="word-lookup-dict"
            href={dict.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t("wordLookup.externalDict", { dict: dict.name })} ↗
          </a>
        </div>
      </div>
    </div>
  );
}
