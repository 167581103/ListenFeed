"use client";

import { resolveLocalizedTerms, resolveLocalizedText, type LocalizedText } from "@/lib/i18n";
import type { ListeningSegment } from "@/lib/listening-segments";
import { useI18n } from "./i18n-provider";

function translationBarWidths(text: string): { first: number; second: number | null } {
  const first = Math.min(92, Math.max(46, 42 + (text.length % 44)));
  const second = text.length > 28 ? Math.min(68, Math.max(28, 24 + (text.length % 32))) : null;
  return { first, second };
}

export function ListeningSheet({
  index,
  total,
  segment,
  revealed,
  translationRevealed,
  notes,
  onClose,
  onReplay,
  onRevealTranscript,
  onRevealTranslation,
}: {
  index: number;
  total: number;
  segment: ListeningSegment | null;
  revealed: boolean;
  translationRevealed: boolean;
  notes?: LocalizedText;
  onClose: () => void;
  onReplay: () => void;
  onRevealTranscript: () => void;
  onRevealTranslation: () => void;
}) {
  const { locale, translationLocale, t } = useI18n();
  const speaker = segment ? resolveLocalizedText(segment.speaker, locale) : "";
  const translation = segment ? resolveLocalizedText(segment.translation, translationLocale) : "";
  const terms = segment ? resolveLocalizedTerms(segment.terms, translationLocale) : [];
  const localizedNotes = resolveLocalizedText(notes, translationLocale);
  const last = total > 0 && index === total - 1;
  const barWidths = translation ? translationBarWidths(translation) : null;

  return (
    <section className="listening-sheet" aria-label={t("listening.sectionLabel")}>
      <header className="listening-top">
        <button type="button" className="account-entry" onClick={onClose}>
          {t("listening.back")}
        </button>
        {total > 0 && (
          <span className="card-id">{t("listening.sentenceProgress", { current: index + 1, total })}</span>
        )}
        {segment ? (
          <button type="button" className="account-entry" onClick={onReplay}>
            {t("listening.replay")}
          </button>
        ) : (
          <span aria-hidden="true" />
        )}
      </header>

      <div className="listening-body">
        {!segment && <p className="stage-status">{t("listening.noTranscript")}</p>}

        {segment && !revealed && (
          <button
            type="button"
            className="listening-blind-card"
            onClick={onRevealTranscript}
          >
            <span className="redacted-bars" aria-hidden="true">
              <span className="redacted-bar" style={{ width: "86%" }} />
              <span className="redacted-bar" style={{ width: "64%" }} />
              <span className="redacted-bar translation" style={{ width: "48%" }} />
            </span>
            <span className="listening-blind-hint">{t("listening.blindHint")}</span>
          </button>
        )}

        {segment && revealed && (
          <div className="answer">
            {speaker && <p className="speaker">{speaker}</p>}
            <p className="sentence-line">{segment.line}</p>
            {translation &&
              (translationRevealed ? (
                <p className="translation">{translation}</p>
              ) : (
                <button
                  type="button"
                  className="listening-translation-mask"
                  aria-label={t("listening.revealTranslation")}
                  onClick={onRevealTranslation}
                >
                  <span className="redacted-bars" aria-hidden="true">
                    <span className="redacted-bar translation" style={{ width: `${barWidths!.first}%` }} />
                    {barWidths!.second !== null && (
                      <span className="redacted-bar translation" style={{ width: `${barWidths!.second}%` }} />
                    )}
                  </span>
                </button>
              ))}
            {terms.length > 0 && (
              <ul className="terms">
                {terms.map((term) => (
                  <li key={term}>{term}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {revealed && last && localizedNotes && <p className="read-notes listening-notes">{localizedNotes}</p>}
      </div>
    </section>
  );
}
