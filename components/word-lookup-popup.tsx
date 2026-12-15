"use client";

import { useEffect, useLayoutEffect, useRef, type PointerEvent } from "react";
import { resolveLocalizedText } from "@/lib/i18n";
import {
  buildConjugations,
  orderConjugations,
  orderSenses,
  resolveExternalDictionary,
  resolveFormLabel,
  resolvePosLabel,
} from "@/lib/word-lookup";
import { useI18n } from "./i18n-provider";
import type { SelectedWord } from "./tokenized-sentence";

const POPUP_GAP_PX = 8;
const POPUP_EDGE_PX = 4;
const POPUP_MIN_HEIGHT_PX = 120;

export function WordLookupPopup({
  selection,
  language,
  onClose,
}: {
  selection: SelectedWord | null;
  language?: string;
  onClose: () => void;
}) {
  const { translationLocale, t } = useI18n();
  const layerRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useLayoutEffect(() => {
    if (!selection) return;

    const positionDialog = () => {
      const layer = layerRef.current;
      const dialog = dialogRef.current;
      const anchor = selection.anchorElement;
      if (!layer || !dialog) return;
      if (!anchor.isConnected) {
        onCloseRef.current();
        return;
      }

      const layerRect = layer.getBoundingClientRect();
      const wordRect = anchor.getBoundingClientRect();
      const scrollContainer = anchor.closest(".surface-stage, .listening-body");
      const clipRect = scrollContainer ? scrollContainer.getBoundingClientRect() : layerRect;
      if (wordRect.bottom < clipRect.top || wordRect.top > clipRect.bottom) {
        onCloseRef.current();
        return;
      }

      dialog.style.maxHeight = "";
      const dialogRect = dialog.getBoundingClientRect();

      const maxLeft = Math.max(0, layerRect.width - dialogRect.width);
      const left = Math.max(0, Math.min(wordRect.left - layerRect.left, maxLeft));

      const spaceBelow = Math.floor(layerRect.bottom - wordRect.bottom - POPUP_GAP_PX - POPUP_EDGE_PX);
      const spaceAbove = Math.floor(wordRect.top - layerRect.top - POPUP_GAP_PX - POPUP_EDGE_PX);

      let top: number;
      let maxHeight: number;
      if (dialogRect.height <= spaceBelow || spaceBelow >= spaceAbove) {
        top = Math.max(POPUP_EDGE_PX, wordRect.bottom - layerRect.top + POPUP_GAP_PX);
        maxHeight = Math.max(POPUP_MIN_HEIGHT_PX, spaceBelow);
      } else {
        maxHeight = Math.max(POPUP_MIN_HEIGHT_PX, spaceAbove);
        const placedHeight = Math.min(dialogRect.height, maxHeight);
        top = Math.max(POPUP_EDGE_PX, wordRect.top - layerRect.top - POPUP_GAP_PX - placedHeight);
      }

      dialog.style.left = `${Math.round(left)}px`;
      dialog.style.top = `${Math.round(top)}px`;
      dialog.style.maxHeight = `${maxHeight}px`;
    };

    positionDialog();
    window.addEventListener("resize", positionDialog);
    window.addEventListener("scroll", positionDialog, true);
    return () => {
      window.removeEventListener("resize", positionDialog);
      window.removeEventListener("scroll", positionDialog, true);
    };
  }, [selection, translationLocale]);

  useEffect(() => {
    if (!selection) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current();
    };
    const onPointerDown = (event: globalThis.PointerEvent) => {
      const dialog = dialogRef.current;
      const target = event.target;
      if (!dialog || !(target instanceof Node)) return;
      if (dialog.contains(target)) return;
      if (target instanceof Element && target.closest(".word-token")) return;
      onCloseRef.current();
    };

    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [selection]);

  if (!selection) return null;

  const { token, entry } = selection;
  const conjugations = orderConjugations(buildConjugations(entry), token.formId);
  const rankedSenses = orderSenses(entry.senses, token.senseIndex ?? 0);
  const dict = resolveExternalDictionary(entry.lemma, language, translationLocale);

  const stopShellSwipe = (event: PointerEvent<HTMLElement>) => {
    event.stopPropagation();
  };

  return (
    <div ref={layerRef} className="word-lookup-layer">
      <div
        ref={dialogRef}
        className="word-lookup-dialog"
        role="dialog"
        aria-modal="false"
        aria-label={t("wordLookup.dialogLabel")}
        onPointerDown={stopShellSwipe}
      >
        <div className="word-lookup-head">
          <div className="word-lookup-head-main">
            <span className="word-lookup-lemma">{entry.lemma}</span>
            {entry.reading && entry.reading !== entry.lemma && (
              <span className="word-lookup-reading">{entry.reading}</span>
            )}
            <span className="word-lookup-pos">{resolvePosLabel(entry.pos, translationLocale)}</span>
          </div>
          <button
            type="button"
            className="word-lookup-close"
            aria-label={t("wordLookup.close")}
            onClick={onClose}
          >
            ×
          </button>
        </div>

        {conjugations.length > 0 && (
          <div
            className="word-lookup-forms"
            role="list"
            aria-label={t("wordLookup.conjugationsLabel")}
            onPointerDown={stopShellSwipe}
          >
            {conjugations.map((tag, index) => {
              const active = index === 0 && tag.id === token.formId;
              return (
                <div
                  key={tag.id}
                  role="listitem"
                  className={active ? "word-lookup-form active" : "word-lookup-form"}
                >
                  <span className="word-lookup-form-label">
                    {resolveFormLabel(tag.id, entry.pos, translationLocale)}
                  </span>
                  <span className="word-lookup-form-surface">
                    {active ? token.text : tag.surface}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        <ol className="word-lookup-senses" aria-label={t("wordLookup.sensesLabel")}>
          {rankedSenses.map((item, displayIndex) => (
            <li
              key={item.originalIndex}
              className={item.isActive ? "word-lookup-sense active" : "word-lookup-sense"}
            >
              <span className="word-lookup-sense-index">{displayIndex + 1}</span>
              <span className="word-lookup-sense-text">
                {resolveLocalizedText(item.sense, translationLocale)}
              </span>
            </li>
          ))}
        </ol>

        <div className="word-lookup-foot">
          <a
            className="word-lookup-dict"
            href={dict.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t("wordLookup.externalDict", { dict: dict.name })} ↗
          </a>
        </div>
      </div>
    </div>
  );
}
