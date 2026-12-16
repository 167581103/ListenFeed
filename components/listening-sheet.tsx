"use client";

import { resolveLocalizedTerms, resolveLocalizedText, type LocalizedText } from "@/lib/i18n";
import type { ListeningPracticeMode } from "@/lib/learning-store";
import type { ListeningSegment } from "@/lib/listening-segments";
import { isInteractivePointerTarget } from "@/lib/shell-swipe";
import type { GlossaryMap } from "@/lib/word-lookup";
import { useI18n } from "./i18n-provider";
import { ListeningPractice, PracticeModeBar, PracticeSentence, ShadowControl } from "./listening-practice";
import { type SelectedWord } from "./tokenized-sentence";

function translationBarWidths(text: string): { first: number; second: number | null } {
  const first = Math.min(92, Math.max(46, 42 + (text.length % 44)));
  const second = text.length > 28 ? Math.min(68, Math.max(28, 24 + (text.length % 32))) : null;
  return { first, second };
}

export function ListeningSheet({
  index,
  total,
  segment,
  allSegments,
  glossary,
  language,
  seed,
  mode,
  onModeChange,
  isHard,
  onToggleHard,
  activeWordKey,
  revealed,
  translationRevealed,
  notes,
  onSelectWord,
  onClose,
  onPrev,
  onReplay,
  onPrimary,
  onMissed,
  onRevealTranslation,
}: {
  index: number;
  total: number;
  segment: ListeningSegment | null;
  allSegments: ListeningSegment[];
  glossary?: GlossaryMap;
  language?: string;
  seed: string;
  mode: ListeningPracticeMode;
  onModeChange: (mode: ListeningPracticeMode) => void;
  isHard: boolean;
  onToggleHard: () => void;
  activeWordKey?: string | null;
  revealed: boolean;
  translationRevealed: boolean;
  notes?: LocalizedText;
  onSelectWord?: (selection: SelectedWord | null) => void;
  onClose: () => void;
  onPrev: () => void;
  onReplay: () => void;
  onPrimary: () => void;
  onMissed?: () => void;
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
    <section
      className="listening-sheet"
      aria-label={t("listening.sectionLabel")}
      onPointerDown={(event) => {
        if (isInteractivePointerTarget(event.target)) event.stopPropagation();
      }}
    >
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
        {segment && !revealed && (
          <ListeningPractice
            segment={segment}
            allSegments={allSegments}
            glossary={glossary}
            language={language}
            seed={seed}
            mode={mode}
            onModeChange={onModeChange}
            isHard={isHard}
            onToggleHard={onToggleHard}
            onSolved={onPrimary}
            onMissed={onMissed}
          />
        )}
        {segment && revealed && (
          <div className="answer">
            <PracticeModeBar mode={mode} onModeChange={onModeChange} />
            <div className="listening-reveal-tools">
              <button type="button" className="practice-chip" aria-pressed={isHard} onClick={onToggleHard}>
                {isHard ? t("practice.markedHard") : t("practice.markHard")}
              </button>
            </div>
            <PracticeSentence
              text={segment.line}
              tokens={segment.tokens}
              glossary={glossary}
              sentenceKey={`listening-${index}`}
              activeWordKey={activeWordKey}
              onSelectWord={onSelectWord}
            />
            {speaker && <p className="speaker">{speaker}</p>}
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
          <ShadowControl key={seed} />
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
