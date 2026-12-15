"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { apiBase } from "@/lib/api-base";
import { preferredAudioTrack } from "@/lib/audio-preload";
import { resolveLocalizedText } from "@/lib/i18n";
import { mediaUrl } from "@/lib/media";
import { loadSession } from "@/lib/session-store";
import type { VocabOccurrenceItem, VocabOccurrencesResponse } from "@/lib/vocab-occurrences";
import {
  buildConjugations,
  orderConjugations,
  orderSenses,
  resolveExternalDictionary,
  resolveFormChainLabel,
  resolveFormLabel,
  resolvePosLabel,
} from "@/lib/word-lookup";
import { useI18n } from "./i18n-provider";
import type { SelectedWord } from "./tokenized-sentence";

const POPUP_GAP_PX = 8;
const POPUP_EDGE_PX = 4;
const POPUP_MIN_HEIGHT_PX = 120;
const OCCURRENCE_CACHE_LIMIT = 60;

const occurrenceCache = new Map<string, VocabOccurrenceItem[]>();

function cacheOccurrences(key: string, items: VocabOccurrenceItem[]) {
  if (occurrenceCache.size >= OCCURRENCE_CACHE_LIMIT) {
    const oldest = occurrenceCache.keys().next().value;
    if (oldest) occurrenceCache.delete(oldest);
  }
  occurrenceCache.set(key, items);
}

export function WordLookupPopup({
  selection,
  language,
  currentCardId,
  currentLinePosition,
  onPauseCardAudio,
  onClose,
}: {
  selection: SelectedWord | null;
  language?: string;
  currentCardId?: string;
  currentLinePosition?: number;
  onPauseCardAudio?: () => void;
  onClose: () => void;
}) {
  const { locale, translationLocale, t } = useI18n();
  const layerRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  const clipAudioRef = useRef<HTMLAudioElement | null>(null);
  const clipEndRef = useRef<number | null>(null);

  const [fetchedKey, setFetchedKey] = useState<string | null>(null);
  const [fetchedOccurrences, setFetchedOccurrences] = useState<VocabOccurrenceItem[]>([]);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [playingClip, setPlayingClip] = useState<{ requestKey: string; clipId: string } | null>(null);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  const stopClip = useCallback(() => {
    const el = clipAudioRef.current;
    if (el) {
      el.pause();
      el.removeAttribute("src");
      el.load();
    }
    clipEndRef.current = null;
    setPlayingClip(null);
  }, []);

  const vocabId = selection?.entry.vocabId;
  const activeSenseIndex = selection?.token.senseIndex ?? 0;
  const session = typeof window !== "undefined" ? loadSession() : null;
  const requestKey = vocabId
    ? `${session?.user.id ?? "anon"}:${vocabId}:${activeSenseIndex}:${currentCardId ?? ""}:${currentLinePosition ?? ""}`
    : null;

  useEffect(() => {
    if (!requestKey || !vocabId) return;
    if (occurrenceCache.has(requestKey)) return;

    const controller = new AbortController();
    const params = new URLSearchParams();
    params.set("senseIndex", String(activeSenseIndex));
    if (currentCardId) params.set("excludeCard", currentCardId);
    if (currentLinePosition !== undefined) params.set("excludeLine", String(currentLinePosition));
    params.set("limit", "6");

    const headers: Record<string, string> = {};
    if (session?.token) headers.Authorization = `Bearer ${session.token}`;

    fetch(`${apiBase()}/vocab/${encodeURIComponent(vocabId)}/occurrences?${params.toString()}`, {
      headers,
      signal: controller.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<VocabOccurrencesResponse>) : null))
      .then((payload) => {
        if (!payload || controller.signal.aborted) return;
        const items = Array.isArray(payload.occurrences) ? payload.occurrences : [];
        cacheOccurrences(requestKey, items);
        setFetchedKey(requestKey);
        setFetchedOccurrences(items);
      })
      .catch(() => {
        // Silently degrade if offline or Worker not yet updated.
      });

    return () => controller.abort();
  }, [activeSenseIndex, currentCardId, currentLinePosition, requestKey, session?.token, vocabId]);

  useEffect(() => {
    return () => {
      const el = clipAudioRef.current;
      if (el) {
        el.pause();
        el.removeAttribute("src");
      }
      clipEndRef.current = null;
    };
  }, [selection]);

  const occurrences =
    requestKey == null
      ? []
      : occurrenceCache.get(requestKey) ?? (fetchedKey === requestKey ? fetchedOccurrences : []);
  const examplesExpanded = requestKey !== null && expandedKey === requestKey;
  const playingClipId =
    requestKey !== null && playingClip && playingClip.requestKey === requestKey
      ? playingClip.clipId
      : null;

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
  }, [examplesExpanded, occurrences.length, selection, translationLocale]);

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

  const togglePlayOccurrence = (occ: VocabOccurrenceItem) => {
    const clipId = `${occ.cardId}:${occ.linePosition}:${occ.tokenIndex}`;
    if (playingClipId === clipId) {
      stopClip();
      return;
    }

    onPauseCardAudio?.();
    let el = clipAudioRef.current;
    if (!el) {
      el = new Audio();
      el.preload = "auto";
      el.addEventListener("timeupdate", () => {
        if (clipEndRef.current !== null && el && el.currentTime >= clipEndRef.current) {
          el.pause();
          clipEndRef.current = null;
          setPlayingClip(null);
        }
      });
      el.addEventListener("ended", () => {
        clipEndRef.current = null;
        setPlayingClip(null);
      });
      el.addEventListener("error", () => {
        clipEndRef.current = null;
        setPlayingClip(null);
      });
      clipAudioRef.current = el;
    }

    const src = mediaUrl(preferredAudioTrack(occ.audio));
    const startSec = typeof occ.startMs === "number" ? Math.max(0, occ.startMs / 1000) : 0;
    clipEndRef.current = typeof occ.endMs === "number" && occ.endMs > (occ.startMs ?? 0) ? occ.endMs / 1000 : null;

    const startPlayback = () => {
      if (!el) return;
      if (startSec > 0) {
        try {
          el.currentTime = startSec;
        } catch {
          // Ignore seek errors on streams without duration metadata.
        }
      }
      el.play().catch(() => {
        clipEndRef.current = null;
        setPlayingClip(null);
      });
    };

    if (requestKey) setPlayingClip({ requestKey, clipId });
    if (el.src !== src) {
      el.src = src;
      el.addEventListener("loadedmetadata", startPlayback, { once: true });
      el.load();
    } else {
      startPlayback();
    }
  };

  if (!selection) return null;

  const { token, entry } = selection;
  const effectiveChain =
    token.formChain && token.formChain.length > 0
      ? token.formChain
      : token.formId
        ? [token.formId]
        : [];
  const isCompoundForm = effectiveChain.length >= 2;
  const singleActiveFormId = effectiveChain.length === 1 ? effectiveChain[0] : undefined;
  const conjugations = orderConjugations(buildConjugations(entry), singleActiveFormId);
  const compoundLabel = isCompoundForm
    ? resolveFormChainLabel(effectiveChain, entry.pos, translationLocale)
    : null;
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
            onClick={() => {
              stopClip();
              onClose();
            }}
          >
            ×
          </button>
        </div>

        {(compoundLabel !== null || conjugations.length > 0) && (
          <div
            className="word-lookup-forms"
            role="list"
            aria-label={t("wordLookup.conjugationsLabel")}
            onPointerDown={stopShellSwipe}
          >
            {compoundLabel !== null && (
              <div role="listitem" className="word-lookup-form active">
                <span className="word-lookup-form-label">{compoundLabel}</span>
                <span className="word-lookup-form-surface">{token.text}</span>
              </div>
            )}
            {conjugations.map((tag, index) => {
              const active = !isCompoundForm && index === 0 && tag.id === singleActiveFormId;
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

        {occurrences.length > 0 && requestKey && (
          <div className="word-lookup-examples">
            <button
              type="button"
              className="word-lookup-examples-toggle"
              aria-expanded={examplesExpanded}
              onClick={() => setExpandedKey(examplesExpanded ? null : requestKey)}
            >
              <span>{t("wordLookup.occurrencesToggle", { count: occurrences.length })}</span>
              <span aria-hidden="true">{examplesExpanded ? "▾" : "▸"}</span>
            </button>
            {examplesExpanded && (
              <ul className="word-lookup-examples-list">
                {occurrences.map((occ) => {
                  const clipId = `${occ.cardId}:${occ.linePosition}:${occ.tokenIndex}`;
                  const playing = playingClipId === clipId;
                  const title = resolveLocalizedText(occ.cardTitle, locale);
                  const translation = occ.translation ? resolveLocalizedText(occ.translation, translationLocale) : "";
                  const meta = occ.sameCard
                    ? t("wordLookup.sameCard")
                    : `${occ.seq != null ? `#${occ.seq} · ` : ""}${title}`;
                  return (
                    <li key={clipId} className="word-lookup-example">
                      <button
                        type="button"
                        className={playing ? "word-lookup-example-play active" : "word-lookup-example-play"}
                        aria-label={playing ? t("wordLookup.stopExample") : t("wordLookup.playExample")}
                        onClick={() => togglePlayOccurrence(occ)}
                      >
                        {playing ? "■" : "▶"}
                      </button>
                      <div className="word-lookup-example-body">
                        <p className="word-lookup-example-line">
                          {renderHighlightedLine(occ.line, occ.surface)}
                        </p>
                        {translation && <p className="word-lookup-example-trans">{translation}</p>}
                        <span className="word-lookup-example-meta">{meta}</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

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

function renderHighlightedLine(line: string, surface: string) {
  if (!surface) return line;
  const idx = line.indexOf(surface);
  if (idx < 0) return line;
  return (
    <>
      {line.slice(0, idx)}
      <strong className="word-lookup-example-surface">{surface}</strong>
      {line.slice(idx + surface.length)}
    </>
  );
}
