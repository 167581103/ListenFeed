"use client";

import { resolveLocalizedTerms, resolveLocalizedText, type LocalizedText } from "@/lib/i18n";
import type { ListeningSegment } from "@/lib/listening-segments";
import { useI18n } from "./i18n-provider";

export function ListeningSheet({
  index,
  total,
  segment,
  revealed,
  notes,
  onClose,
  onPrev,
  onReplay,
  onPrimary,
}: {
  index: number;
  total: number;
  segment: ListeningSegment | null;
  revealed: boolean;
  notes?: LocalizedText;
  onClose: () => void;
  onPrev: () => void;
  onReplay: () => void;
  onPrimary: () => void;
}) {
  const { locale, t } = useI18n();
  const speaker = segment ? resolveLocalizedText(segment.speaker, locale) : "";
  const translation = segment ? resolveLocalizedText(segment.translation, locale) : "";
  const terms = segment ? resolveLocalizedTerms(segment.terms, locale) : [];
  const localizedNotes = resolveLocalizedText(notes, locale);
  const last = total > 0 && index === total - 1;
  const primary = !segment
    ? ""
    : !revealed
      ? t("listening.understood")
      : last
        ? t("listening.replayFull")
        : t("listening.nextSentence");

  return (
    <section className="listening-sheet" aria-label={t("listening.sectionLabel")}>
      <header className="listening-top">
        <button type="button" className="account-entry" onClick={onClose}>
          {t("listening.back")}
        </button>
        {total > 0 && (
          <span className="card-id">{t("listening.sentenceProgress", { current: index + 1, total })}</span>
        )}
      </header>
      <div className="listening-body">
        {!segment && <p className="stage-status">{t("listening.noTranscript")}</p>}
        {segment && revealed && (
          <div className="answer">
            {speaker && <p className="speaker">{speaker}</p>}
            <p className="sentence-line">{segment.line}</p>
            {translation && <p className="translation">{translation}</p>}
            {terms.length > 0 && (
              <ul className="terms">
                {terms.map((term) => (
                  <li key={term}>{term}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {revealed && last && localizedNotes && <p className="read-notes">{localizedNotes}</p>}
      </div>
      {segment && (
        <div className="listening-actions">
          <div className="listening-pair">
            <button type="button" className="secondary-action" onClick={onPrev} disabled={index === 0}>
              {t("listening.prevSentence")}
            </button>
            <button type="button" className="secondary-action" onClick={onPrimary}>
              {primary}
            </button>
          </div>
          <button type="button" className="primary-action" onClick={onReplay}>
            {t("listening.replay")}
          </button>
        </div>
      )}
    </section>
  );
}
