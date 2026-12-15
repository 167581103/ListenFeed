"use client";

import {
  isTokenClickable,
  type GlossaryEntry,
  type GlossaryMap,
  type TextToken,
} from "@/lib/word-lookup";

export type SelectedWord = {
  tokenKey: string;
  token: TextToken;
  entry: GlossaryEntry;
  anchorElement: HTMLElement;
};

export function TokenizedSentence({
  text,
  tokens,
  glossary,
  sentenceKey,
  activeWordKey,
  onSelectWord,
}: {
  text: string;
  tokens?: TextToken[];
  glossary?: GlossaryMap;
  sentenceKey: string;
  activeWordKey?: string | null;
  onSelectWord?: (selection: SelectedWord | null) => void;
}) {
  if (!tokens || tokens.length === 0 || !glossary || !onSelectWord) {
    return <p className="sentence-line">{text}</p>;
  }

  return (
    <p className="sentence-line">
      {tokens.map((token, index) => {
        const tokenKey = `${sentenceKey}:${index}`;
        if (!isTokenClickable(token, glossary) || !token.ref) {
          return <span key={tokenKey}>{token.text}</span>;
        }
        const entry = glossary[token.ref];
        const active = activeWordKey === tokenKey;
        return (
          <button
            key={tokenKey}
            type="button"
            className={active ? "word-token active" : "word-token"}
            aria-pressed={active}
            onClick={(event) => {
              onSelectWord(
                active
                  ? null
                  : { tokenKey, token, entry, anchorElement: event.currentTarget },
              );
            }}
          >
            {token.text}
          </button>
        );
      })}
    </p>
  );
}
