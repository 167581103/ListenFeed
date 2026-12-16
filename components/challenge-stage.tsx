"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { PublishedItem } from "@/lib/feed-types";
import { resolveLocalizedTerms, resolveLocalizedText } from "@/lib/i18n";
import type { ListeningPracticeMode } from "@/lib/learning-store";
import type { ListeningSegment } from "@/lib/listening-segments";
import { pickChallengeSentenceIndex } from "@/lib/listening-practice";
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

export function ChallengeStage({
  item,
  segments,
  hardSentences,
  isActive,
  glossary,
  language,
  mode,
  onModeChange,
  onSolved,
  onMissed,
  onToggleHard,
  onBrowseFull,
  onIndexChange,
  activeWordKey,
  onSelectWord,
  playSegment,
}: {
  item: PublishedItem;
  segments: ListeningSegment[];
  hardSentences: number[];
  isActive: boolean;
  glossary?: GlossaryMap;
  language?: string;
  mode: ListeningPracticeMode;
  onModeChange: (mode: ListeningPracticeMode) => void;
  onSolved: (index: number) => void;
  onMissed: (index: number) => void;
  onToggleHard: (index: number) => void;
  onBrowseFull: () => void;
  onIndexChange?: (index: number) => void;
  activeWordKey?: string | null;
  onSelectWord?: (selection: SelectedWord | null) => void;
  playSegment: (startMs: number, endMs: number) => void;
}) {
  const { locale, translationLocale, t } = useI18n();
  const [activationId, setActivationId] = useState(() => (isActive ? item.id : ""));
  const [session, setSession] = useState(() => (isActive ? 1 : 0));
  const [roll, setRoll] = useState(0);
  const [plan, setPlan] = useState({ token: "", index: 0 });
  const [localSolved, setLocalSolved] = useState(false);
  const [translationOpen, setTranslationOpen] = useState(false);
  const [solvedFor, setSolvedFor] = useState("");
  const onIndexChangeRef = useRef(onIndexChange);

  if (isActive && activationId !== item.id) {
    setActivationId(item.id);
    setSession((value) => value + 1);
    setRoll(0);
  } else if (!isActive && activationId !== "") {
    setActivationId("");
  }

  const token = isActive && session > 0 && segments.length > 0 ? `${item.id}:${session}:${roll}` : "";
  if (token && token !== plan.token) {
    const avoid = roll === 0 ? -1 : plan.index;
    let next = pickChallengeSentenceIndex(segments, hardSentences, token);
    if (segments.length > 1 && next === avoid && roll > 0) {
      const alt = pickChallengeSentenceIndex(segments, hardSentences, `${token}:alt`);
      next = alt === avoid ? (avoid + 1) % segments.length : alt;
    }
    setPlan({ token, index: next });
  }
  if (token !== solvedFor) {
    setSolvedFor(token);
    setLocalSolved(false);
    setTranslationOpen(false);
  }

  const index = plan.index;

  useEffect(() => {
    onIndexChangeRef.current = onIndexChange;
  }, [onIndexChange]);

  useEffect(() => {
    if (!isActive || !token) return;
    onIndexChangeRef.current?.(index);
    const segment = segments[index];
    if (!segment) return;
    const timer = window.setTimeout(() => playSegment(segment.startMs, segment.endMs), 0);
    return () => window.clearTimeout(timer);
  }, [index, isActive, playSegment, segments, token]);

  const segment = segments[index] ?? null;
  const title = resolveLocalizedText(item.data?.title, locale) || item.question;
  const speaker = segment ? resolveLocalizedText(segment.speaker, locale) : "";
  const translation = segment ? resolveLocalizedText(segment.translation, translationLocale) : "";
  const terms = segment ? resolveLocalizedTerms(segment.terms, translationLocale) : [];
  const barWidths = translation ? translationBarWidths(translation) : null;
  const solved = localSolved;

  const replay = () => {
    const current = segments[index];
    if (current) playSegment(current.startMs, current.endMs);
  };

  const another = () => setRoll((value) => value + 1);

  if (!segment) return null;

  const practiceMode: ListeningPracticeMode = mode === "blind" ? "dictation" : mode;

  return (
    <div
      className="challenge-stage"
      onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
        if (isInteractivePointerTarget(event.target)) event.stopPropagation();
      }}
    >
      <header className="challenge-head">
        <div className="challenge-kicker">
          <span className="challenge-badge">{t("challenge.badge", { current: index + 1, total: segments.length })}</span>
          <span className="challenge-actions">
            <button type="button" className="mini-action" onClick={onBrowseFull}>
              {t("challenge.fullAudio")}
            </button>
            <button type="button" className="mini-action" onClick={another} disabled={segments.length < 2}>
              {t("challenge.another")}
            </button>
          </span>
        </div>
        <h2 className="question">{title}</h2>
      </header>

      {solved ? (
        <div className="answer">
          <PracticeModeBar mode={practiceMode} onModeChange={onModeChange} allowBlind={false} />
          <div className="listening-reveal-tools">
            <button
              type="button"
              className="practice-chip"
              aria-pressed={hardSentences.includes(index)}
              onClick={() => onToggleHard(index)}
            >
              {hardSentences.includes(index) ? t("practice.markedHard") : t("practice.markHard")}
            </button>
          </div>
          <PracticeSentence
            text={segment.line}
            tokens={segment.tokens}
            glossary={glossary}
            sentenceKey={`challenge-${index}`}
            activeWordKey={activeWordKey}
            onSelectWord={onSelectWord}
          />
          {speaker && <p className="speaker">{speaker}</p>}
          {translation &&
            (translationOpen ? (
              <p className="translation">{translation}</p>
            ) : (
              <button
                type="button"
                className="listening-translation-mask"
                aria-label={t("listening.revealTranslation")}
                onClick={() => setTranslationOpen(true)}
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
          <div className="challenge-solved-actions">
            <button type="button" className="mini-action" onClick={replay}>
              {t("challenge.replay")}
            </button>
            <button type="button" className="mini-action" onClick={another} disabled={segments.length < 2}>
              {t("challenge.next")}
            </button>
            <button type="button" className="mini-action" onClick={onBrowseFull}>
              {t("challenge.fullCard")}
            </button>
          </div>
        </div>
      ) : (
        <ListeningPractice
          segment={segment}
          allSegments={segments}
          glossary={glossary}
          language={language}
          seed={`${item.id}:${index}:${session}:${roll}`}
          mode={practiceMode}
          onModeChange={onModeChange}
          isHard={hardSentences.includes(index)}
          onToggleHard={() => onToggleHard(index)}
          onSolved={() => {
            setLocalSolved(true);
            onSolved(index);
          }}
          onMissed={() => onMissed(index)}
          allowBlind={false}
        />
      )}
      <ShadowControl key={`${item.id}:${index}:${session}:${roll}`} />
    </div>
  );
}
