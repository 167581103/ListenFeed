"use client";

import { resolveLocalizedTerms, resolveLocalizedText, type LocalizedText } from "@/lib/i18n";
import type { ListeningSegment } from "@/lib/listening-segments";
import type { GlossaryMap } from "@/lib/word-lookup";
import { useI18n } from "./i18n-provider";
import { TokenizedSentence, type SelectedWord } from "./tokenized-sentence";

function translationBarWidths(text: string): { first: number; second: number | null } {
  const first = Math.min(92, Math.max(46, 42 + (text.length % 44)));
  const second = text.length > 28 ? Math.min(68, Math.max(28, 24 + (text.length % 32))) : null;
  return { first, second };
}

export function ListeningSheet({
  index,
  total,
  segment,
  glossary,
  activeWordKey,
  revealed,
  translationRevealed,
  notes,
  onSelectWord,
  onClose,
  onPrev,
  onReplay,
  onPrimary,
  onRevealTranslation,
}: {
  index: number;
  total: number;
  segment: ListeningSegment | null;
  glossary?: GlossaryMap;
  activeWordKey?: string | null;
  revealed: boolean;
  translationRevealed: boolean;
  notes?: LocalizedText;
  onSelectWord?: (selection: SelectedWord | null) => void;
  onClose: () => void;
  onPrev: () => void;
  onReplay: () => void;
  onPrimary: () => void;
  onRevealTranslation: () => void;
}) {
  const { locale, translationLocale, t } = useI18n();
  const speaker = segment ? resolveLocalizedText(segment.speaker, locale) : "";
  const translation = segment ? resolveLocalizedText(segment.translation, translationLocale) : "";
  const terms = segment ? resolveLocalizedTerms(segment.terms, translationLocale) : [];
  const localizedNotes = resolveLocalizedText(notes, translationLocale);
  const last = total > 0 && index === total - 1;
  const primary = !segment
    ? ""
    : !revealed
      ? t("listening.understood")
      : last
        ? t("listening.replayFull")
        : t("listening.nextSentence");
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
      </header>
      <div className="listening-body">
        {!segment && <p className="stage-status">{t("listening.noTranscript")}</p>}
        {segment && revealed && (
          <div className="answer">
            {speaker && <p className="speaker">{speaker}</p>}
            <TokenizedSentence
              text={segment.line}
              tokens={segment.tokens}
              glossary={glossary}
              sentenceKey={`listening-${index}`}
              activeWordKey={activeWordKey}
              onSelectWord={onSelectWord}
            />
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
