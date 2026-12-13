"use client";

import type { CompositePresentation, PresentationBlock, PresentationKind, PresentationRenderer } from "./types";

function BlockList({
  blocks,
  hideTranslation,
  dialogue,
}: {
  blocks: PresentationBlock[];
  hideTranslation: boolean;
  dialogue?: boolean;
}) {
  return (
    <ol className={dialogue ? "dialogue-blocks" : "read-blocks"}>
      {blocks.map((block, index) => {
        const key = `${block.speaker ?? "line"}-${index}`;
        const copy = (
          <>
            <p className="sentence-line">{block.text}</p>
            {!hideTranslation && block.translation && <p className="translation">{block.translation}</p>}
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
  hideTranslation,
  dialogue,
}: {
  presentation: CompositePresentation;
  hideTranslation: boolean;
  dialogue?: boolean;
}) {
  const blocks = presentation.blocks ?? [];
  if (!presentation.summary && blocks.length === 0 && !presentation.notes) return null;
  return (
    <div className={dialogue ? "presentation-dialogue" : "presentation-text"}>
      {presentation.summary && <p className="composite-summary">{presentation.summary}</p>}
      {blocks.length > 0 && <BlockList blocks={blocks} hideTranslation={hideTranslation} dialogue={dialogue} />}
      {presentation.notes && <p className="read-notes">{presentation.notes}</p>}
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

export function PresentationView({
  presentation,
  hideTranslation,
}: {
  presentation: CompositePresentation;
  hideTranslation: boolean;
}) {
  const Renderer = PRESENTATION_RENDERERS[presentation.kind];
  if (!Renderer) return null;
  return <Renderer presentation={presentation} hideTranslation={hideTranslation} />;
}
