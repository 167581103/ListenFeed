"use client";

import type { GlossaryMap } from "@/lib/word-lookup";
import { useI18n } from "../../i18n-provider";
import { TokenizedSentence, type SelectedWord } from "../../tokenized-sentence";
import type {
  PresentationBlock,
  PresentationKind,
  PresentationRenderer,
  PresentationRendererProps,
} from "./types";

function barWidths(block: PresentationBlock): { primary: number; secondary: number | null; translation: number | null } {
  const primary = Math.min(96, Math.max(58, 52 + (block.text.length % 42)));
  const secondary = block.text.length > 34 ? Math.min(72, Math.max(32, 28 + (block.text.length % 34))) : null;
  const translation = block.translation
    ? Math.min(82, Math.max(40, 36 + (block.translation.length % 36)))
    : null;
  return { primary, secondary, translation };
}

function BlockList({
  lines,
  locked,
  dialogue,
  glossary,
  activeWordKey,
  onSelectWord,
  onRequestReveal,
}: {
  lines: PresentationBlock[];
  locked: boolean;
  dialogue?: boolean;
  glossary?: GlossaryMap;
  activeWordKey?: string | null;
  onSelectWord?: (selection: SelectedWord | null) => void;
  onRequestReveal: () => void;
}) {
  const { t } = useI18n();

  return (
    <ol className={dialogue ? "dialogue-blocks" : "read-blocks"}>
      {lines.map((block, index) => {
        const key = `${block.speaker ?? "line"}-${index}`;
        if (locked) {
          const widths = barWidths(block);
          const bars = (
            <span className="redacted-bars" aria-hidden="true">
              <span className="redacted-bar" style={{ width: `${widths.primary}%` }} />
              {widths.secondary !== null && (
                <span className="redacted-bar" style={{ width: `${widths.secondary}%` }} />
              )}
              {widths.translation !== null && (
                <span className="redacted-bar translation" style={{ width: `${widths.translation}%` }} />
              )}
            </span>
          );

          return (
            <li key={key}>
              <button
                type="button"
                className={dialogue ? `redacted-card dialogue-turn${block.speaker ? "" : " no-speaker"}` : "redacted-card"}
                aria-label={t("composite.redactedBlockLabel", { n: index + 1 })}
                onClick={onRequestReveal}
              >
                {block.speaker && (
                  <span className={dialogue ? "dialogue-speaker" : "speaker"}>{block.speaker}</span>
                )}
                {bars}
              </button>
            </li>
          );
        }

        const copy = (
          <>
            <TokenizedSentence
              text={block.text}
              tokens={block.tokens}
              glossary={glossary}
              sentenceKey={`presentation-${index}`}
              activeWordKey={activeWordKey}
              onSelectWord={onSelectWord}
            />
            {block.translation && <p className="translation">{block.translation}</p>}
            {block.terms && block.terms.length > 0 && (
              <ul className="terms">
                {block.terms.map((term) => (
                  <li key={term}>{term}</li>
                ))}
              </ul>
            )}
          </>
        );

        if (!dialogue) {
          return (
            <li key={key}>
              {block.speaker && <p className="speaker">{block.speaker}</p>}
              {copy}
            </li>
          );
        }

        return (
          <li key={key} className={block.speaker ? "dialogue-turn" : "dialogue-turn no-speaker"}>
            {block.speaker && <p className="dialogue-speaker">{block.speaker}</p>}
            <div className="dialogue-copy">{copy}</div>
          </li>
        );
      })}
    </ol>
  );
}

function PresentationFrame({
  presentation,
  lines,
  locked,
  confirmOpen,
  dialogue,
  glossary,
  activeWordKey,
  onSelectWord,
  onRequestReveal,
  onConfirmReveal,
  onCancelReveal,
}: PresentationRendererProps & { dialogue?: boolean }) {
  const { t } = useI18n();
  if (lines.length === 0 && !presentation.notes) return null;

  return (
    <div className={dialogue ? "presentation-dialogue" : "presentation-text"}>
      {locked && <p className="composite-wait">{t("composite.redactedHint")}</p>}
      {locked && confirmOpen && (
        <div className="composite-confirm" role="alert">
          <p className="composite-confirm-text">{t("composite.revealPrompt")}</p>
          <div className="composite-confirm-actions">
            <button type="button" className="secondary-action" onClick={onCancelReveal}>
              {t("composite.revealCancel")}
            </button>
            <button type="button" className="primary-action" onClick={onConfirmReveal}>
              {t("composite.revealConfirm")}
            </button>
          </div>
        </div>
      )}
      {lines.length > 0 && (
        <BlockList
          lines={lines}
          locked={locked}
          dialogue={dialogue}
          glossary={glossary}
          activeWordKey={activeWordKey}
          onSelectWord={onSelectWord}
          onRequestReveal={onRequestReveal}
        />
      )}
      {!locked && presentation.notes && <p className="read-notes">{presentation.notes}</p>}
    </div>
  );
}

const BriefPresentation: PresentationRenderer = (props) => <PresentationFrame {...props} />;

const ArticlePresentation: PresentationRenderer = (props) => <PresentationFrame {...props} />;

const DialoguePresentation: PresentationRenderer = (props) => <PresentationFrame {...props} dialogue />;

export const PRESENTATION_RENDERERS: Record<PresentationKind, PresentationRenderer> = {
  brief: BriefPresentation,
  article: ArticlePresentation,
  dialogue: DialoguePresentation,
};

export function PresentationView(props: PresentationRendererProps) {
  const Renderer = PRESENTATION_RENDERERS[props.presentation.kind];
  if (!Renderer) return null;
  return <Renderer {...props} />;
}
