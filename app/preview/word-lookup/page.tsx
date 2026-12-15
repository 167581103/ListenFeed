"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ListeningSheet } from "@/components/listening-sheet";
import { PresentationView } from "@/components/templates/composite/presentations";
import type { PresentationBlock } from "@/components/templates/composite/types";
import type { SelectedWord } from "@/components/tokenized-sentence";
import { WordLookupPopup } from "@/components/word-lookup-popup";
import { resolveLocalizedText, SUPPORTED_LOCALES, type Locale } from "@/lib/i18n";
import { createListeningSegments } from "@/lib/listening-segments";
import { WORD_LOOKUP_PREVIEW_ITEM } from "@/lib/word-lookup-preview-data";

type PreviewMode = "transcript" | "listening";

export default function WordLookupPreviewPage() {
  const [mode, setMode] = useState<PreviewMode>("transcript");
  const [translationLocale, setTranslationLocale] = useState<Locale>("zh-CN");
  const [sentenceIndex, setSentenceIndex] = useState(0);
  const [selectedWord, setSelectedWord] = useState<SelectedWord | null>(null);

  const item = WORD_LOOKUP_PREVIEW_ITEM;
  const segments = useMemo(
    () => createListeningSegments(item.transcript, item.durationMs),
    [item],
  );

  const lines: PresentationBlock[] = useMemo(
    () =>
      item.transcript.map((line) => ({
        speaker: resolveLocalizedText(line.speaker, translationLocale) || undefined,
        text: line.line,
        translation: resolveLocalizedText(line.translation, translationLocale) || undefined,
        tokens: line.tokens,
      })),
    [item.transcript, translationLocale],
  );

  const title = resolveLocalizedText(
    (item.data?.title as Parameters<typeof resolveLocalizedText>[0]) ?? item.question,
    translationLocale,
  );
  const summary = resolveLocalizedText(
    ((item.data?.presentation as { summary?: Parameters<typeof resolveLocalizedText>[0] } | undefined)?.summary),
    translationLocale,
  );

  const switchMode = (next: PreviewMode) => {
    setSelectedWord(null);
    setMode(next);
  };

  const segment = segments[sentenceIndex] ?? null;
  const localizedSegment = segment
    ? {
        ...segment,
        translation: resolveLocalizedText(segment.translation, translationLocale),
      }
    : null;

  return (
    <main className="word-preview-page">
      <nav className="word-preview-bar" aria-label="Word lookup preview controls">
        <div className="word-preview-group">
          <Link href="/" className="word-preview-chip">
            ← Feed
          </Link>
          <button
            type="button"
            className="word-preview-chip"
            aria-pressed={mode === "transcript"}
            onClick={() => switchMode("transcript")}
          >
            原译文
          </button>
          <button
            type="button"
            className="word-preview-chip"
            aria-pressed={mode === "listening"}
            onClick={() => switchMode("listening")}
          >
            精听页
          </button>
        </div>

        <div className="word-preview-group" role="group" aria-label="Translation language">
          {SUPPORTED_LOCALES.map((loc) => (
            <button
              key={loc}
              type="button"
              className="word-preview-chip"
              aria-pressed={translationLocale === loc}
              onClick={() => setTranslationLocale(loc)}
            >
              {loc}
            </button>
          ))}
        </div>
      </nav>

      <section className="word-preview-frame" aria-label="Word lookup interactive card preview">
        <article className="surface">
          <div className="surface-main">
            <header className="surface-top">
              <span className="account-entry">{title}</span>
              <span className="card-id">#{item.seq}</span>
            </header>

            <div className="surface-stage">
              <div className="template-composite">
                {summary && <p className="composite-summary">{summary}</p>}
                <PresentationView
                  presentation={{ kind: "article", summary }}
                  lines={lines}
                  locked={false}
                  confirmOpen={false}
                  glossary={item.glossary}
                  activeWordKey={selectedWord?.tokenKey ?? null}
                  onSelectWord={setSelectedWord}
                  onRequestReveal={() => {}}
                  onConfirmReveal={() => {}}
                  onCancelReveal={() => {}}
                />
              </div>
            </div>

            {mode === "listening" && (
              <ListeningSheet
                index={sentenceIndex}
                total={segments.length}
                segment={localizedSegment}
                glossary={item.glossary}
                activeWordKey={selectedWord?.tokenKey ?? null}
                revealed
                translationRevealed
                onSelectWord={setSelectedWord}
                onClose={() => switchMode("transcript")}
                onPrev={() => {
                  if (sentenceIndex > 0) {
                    setSelectedWord(null);
                    setSentenceIndex(sentenceIndex - 1);
                  }
                }}
                onReplay={() => {}}
                onPrimary={() => {
                  setSelectedWord(null);
                  setSentenceIndex((current) => (current + 1) % segments.length);
                }}
                onRevealTranslation={() => {}}
              />
            )}

            <WordLookupPopup
              selection={selectedWord}
              language={item.features?.language}
              translationLocaleOverride={translationLocale}
              onClose={() => setSelectedWord(null)}
            />
          </div>
        </article>
      </section>
    </main>
  );
}
