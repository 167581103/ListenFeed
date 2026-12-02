"use client";

import { boundValue, type CardTemplate } from "@/lib/card-template";

type Block = {
  speaker?: string;
  text?: string;
  translation?: string;
  terms?: string[];
};

export function ReadTemplate({
  template,
  data,
}: {
  template: CardTemplate;
  data: Record<string, unknown>;
}) {
  const title = String(boundValue(data, template.binds, "title") ?? "");
  const blocks = (boundValue(data, template.binds, "blocks") as Block[] | undefined) ?? [];
  const notes = boundValue(data, template.binds, "notes");

  return (
    <div className="template-read">
      <h2 className="question">{title}</h2>
      <ol className="read-blocks">
        {blocks.map((block, index) => (
          <li key={`${block.speaker ?? "line"}-${index}`}>
            {block.speaker && <p className="speaker">{block.speaker}</p>}
            <p className="sentence-line">{block.text}</p>
            {block.translation && <p className="translation">{block.translation}</p>}
            {block.terms && block.terms.length > 0 && (
              <ul className="terms">
                {block.terms.map((term) => (
                  <li key={term}>{term}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
      {typeof notes === "string" && notes.length > 0 && <p className="read-notes">{notes}</p>}
    </div>
  );
}
