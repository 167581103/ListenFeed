"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import {
  formatAudioTime,
  formatPlaybackRate,
  nextPlaybackRate,
  redactedLineWidths,
  segmentIndexAtTime,
} from "@/lib/audio-player";
import { resolveLocalizedText } from "@/lib/i18n";
import type { ListeningSegment } from "@/lib/listening-segments";
import type { FeedAudioController } from "@/lib/use-feed-audio";
import { useI18n } from "./i18n-provider";
import { SpectrumScrubber } from "./spectrum-scrubber";

const LONG_PRESS_MS = 180;
const DRAG_START_PX = 6;
const VERTICAL_CANCEL_PX = 10;
const PREVIEW_TOP_OFFSET_PX = 20;

type PointerGesture = {
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  rect: DOMRect;
  scrubbing: boolean;
  wasPlaying: boolean;
  timer: number | null;
};

export function AudioPlayer({
  segments,
  fallbackDurationMs,
  isActive,
  transcriptViewOpen,
  canToggleTranscript,
  transcriptUnlocked,
  audio,
  onTogglePlay,
  onPrevSentence,
  onNextSentence,
  onSeek,
  onToggleTranscript,
}: {
  segments: ListeningSegment[];
  fallbackDurationMs: number;
  isActive: boolean;
  transcriptViewOpen: boolean;
  canToggleTranscript: boolean;
  transcriptUnlocked: boolean;
  audio: FeedAudioController;
  onTogglePlay: () => void;
  onPrevSentence: () => void;
  onNextSentence: () => void;
  onSeek: (timeMs: number, sentenceIndex: number) => void;
  onToggleTranscript: () => void;
}) {
  const { locale, t } = useI18n();
  const trackRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<PointerGesture | null>(null);
  const lineRefs = useRef<Array<HTMLLIElement | null>>([]);
  const lastHapticSentenceRef = useRef<number>(-1);
  const hasScrolledInSessionRef = useRef(false);

  const [scrubbing, setScrubbing] = useState(false);
  const [scrubRatio, setScrubRatio] = useState(0);
  const [previewOffsetPx, setPreviewOffsetPx] = useState(0);
  const [animatePreviewScroll, setAnimatePreviewScroll] = useState(false);

  const effectiveDurationMs =
    isActive && audio.durationMs > 0 ? audio.durationMs : Math.max(0, fallbackDurationMs);
  const currentTimeMs = isActive ? audio.currentTimeMs : 0;
  const liveRatio =
    isActive && effectiveDurationMs > 0
      ? clamp01(currentTimeMs / effectiveDurationMs)
      : isActive
        ? clamp01(audio.progress)
        : 0;

  const isScrubbingActive = isActive && scrubbing;
  const displayRatio = isScrubbingActive ? scrubRatio : liveRatio;
  const displayTimeMs = isScrubbingActive
    ? Math.round(scrubRatio * effectiveDurationMs)
    : currentTimeMs;

  const isPlaying = isActive && audio.playing;
  const showBuffering = isActive && audio.buffering && !isScrubbingActive;
  const showPlayBlocked = isActive && audio.playBlocked;
  const rateLabel = formatPlaybackRate(audio.playbackRate);
  const hasSegments = segments.length > 0;

  const currentSentenceIdx = useMemo(() => {
    if (!hasSegments) return -1;
    return segmentIndexAtTime(segments, currentTimeMs);
  }, [currentTimeMs, hasSegments, segments]);

  const scrubSentenceIdx = useMemo(() => {
    if (!isScrubbingActive || !hasSegments) return -1;
    return segmentIndexAtTime(segments, displayTimeMs);
  }, [displayTimeMs, hasSegments, isScrubbingActive, segments]);

  const clearTimer = useCallback(() => {
    const gesture = gestureRef.current;
    if (gesture && gesture.timer !== null) {
      window.clearTimeout(gesture.timer);
      gesture.timer = null;
    }
  }, []);

  const ratioFromClientX = (clientX: number, rect: DOMRect): number => {
    if (rect.width <= 0) return 0;
    return clamp01((clientX - rect.left) / rect.width);
  };

  const enterScrubbing = useCallback(
    (clientX: number) => {
      const gesture = gestureRef.current;
      if (!gesture || gesture.scrubbing) return;
      clearTimer();
      gesture.scrubbing = true;
      gesture.wasPlaying = isPlaying;
      hasScrolledInSessionRef.current = false;
      setAnimatePreviewScroll(false);

      const nextRatio = ratioFromClientX(clientX, gesture.rect);
      setScrubRatio(nextRatio);
      setScrubbing(true);

      const nextSentence = hasSegments
        ? segmentIndexAtTime(segments, Math.round(nextRatio * effectiveDurationMs))
        : -1;
      lastHapticSentenceRef.current = nextSentence;

      try {
        trackRef.current?.setPointerCapture(gesture.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable (e.g. synthetic events).
      }

      if (isPlaying) {
        audio.pause();
      }
      triggerHaptic(10);
    },
    [audio, clearTimer, effectiveDurationMs, hasSegments, isPlaying, segments],
  );

  const cancelGesture = useCallback(
    (resumeIfWasPlaying: boolean) => {
      const gesture = gestureRef.current;
      clearTimer();
      gestureRef.current = null;
      hasScrolledInSessionRef.current = false;
      setScrubbing(false);
      setAnimatePreviewScroll(false);
      if (gesture?.scrubbing) {
        try {
          if (trackRef.current?.hasPointerCapture(gesture.pointerId)) {
            trackRef.current.releasePointerCapture(gesture.pointerId);
          }
        } catch {
          // Ignore release failures.
        }
        if (resumeIfWasPlaying && gesture.wasPlaying) {
          audio.resume();
        }
      }
    },
    [audio, clearTimer],
  );

  useEffect(() => {
    if (!isActive && gestureRef.current) {
      cancelGesture(false);
    }
  }, [cancelGesture, isActive]);

  useEffect(() => {
    return () => {
      if (gestureRef.current?.timer !== null && gestureRef.current?.timer !== undefined) {
        window.clearTimeout(gestureRef.current.timer);
      }
    };
  }, []);

  // Smoothly scroll the preview transcript list to keep the active scrubbed sentence highlighted.
  useLayoutEffect(() => {
    if (!isScrubbingActive || scrubSentenceIdx < 0) return;
    const node = lineRefs.current[scrubSentenceIdx];
    if (!node) return;
    const nextOffset = Math.max(0, node.offsetTop - PREVIEW_TOP_OFFSET_PX);
    if (!hasScrolledInSessionRef.current) {
      hasScrolledInSessionRef.current = true;
      setAnimatePreviewScroll(false);
      setPreviewOffsetPx(nextOffset);
    } else {
      setAnimatePreviewScroll(true);
      setPreviewOffsetPx(nextOffset);
    }
  }, [isScrubbingActive, scrubSentenceIdx]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    if (effectiveDurationMs <= 0) return;
    event.stopPropagation();

    const track = trackRef.current;
    if (!track) return;
    clearTimer();

    const rect = track.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;

    const gesture: PointerGesture = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startX,
      startY,
      rect,
      scrubbing: false,
      wasPlaying: isPlaying,
      timer: null,
    };

    gesture.timer = window.setTimeout(() => {
      enterScrubbing(startX);
    }, LONG_PRESS_MS);

    gestureRef.current = gesture;
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    event.stopPropagation();

    if (!gesture.scrubbing) {
      const dx = event.clientX - gesture.startX;
      const dy = event.clientY - gesture.startY;
      if (Math.abs(dy) >= VERTICAL_CANCEL_PX && Math.abs(dy) > Math.abs(dx)) {
        cancelGesture(false);
        return;
      }
      if (Math.abs(dx) >= DRAG_START_PX && Math.abs(dx) >= Math.abs(dy)) {
        enterScrubbing(event.clientX);
      }
      return;
    }

    event.preventDefault();
    const nextRatio = ratioFromClientX(event.clientX, gesture.rect);
    setScrubRatio(nextRatio);

    if (hasSegments) {
      const nextSentence = segmentIndexAtTime(segments, Math.round(nextRatio * effectiveDurationMs));
      if (nextSentence !== lastHapticSentenceRef.current) {
        lastHapticSentenceRef.current = nextSentence;
        triggerHaptic(5);
      }
    }
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    event.stopPropagation();

    const wasScrubbing = gesture.scrubbing;
    const rect = gesture.rect;
    const pointerType = gesture.pointerType;

    clearTimer();
    gestureRef.current = null;
    hasScrolledInSessionRef.current = false;
    setScrubbing(false);
    setAnimatePreviewScroll(false);

    if (wasScrubbing) {
      try {
        if (trackRef.current?.hasPointerCapture(gesture.pointerId)) {
          trackRef.current.releasePointerCapture(gesture.pointerId);
        }
      } catch {
        // Ignore release failures.
      }
    }

    if (wasScrubbing || pointerType === "mouse") {
      const finalRatio = ratioFromClientX(event.clientX, rect);
      const targetTimeMs = Math.round(finalRatio * effectiveDurationMs);
      const targetSentence = hasSegments ? segmentIndexAtTime(segments, targetTimeMs) : 0;
      onSeek(targetTimeMs, targetSentence);
    }
  };

  const handlePointerCancel = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    event.stopPropagation();
    cancelGesture(true);
  };

  const handleTrackKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (effectiveDurationMs <= 0) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      if (hasSegments) onPrevSentence();
      else onSeek(Math.max(0, currentTimeMs - 5000), 0);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      if (hasSegments) onNextSentence();
      else onSeek(Math.min(effectiveDurationMs, currentTimeMs + 5000), 0);
    }
  };

  const atLastSentence = hasSegments && currentSentenceIdx >= segments.length - 1;

  return (
    <div
      className={`audio-player${isScrubbingActive ? " scrubbing" : ""}`}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {isScrubbingActive && hasSegments && (
        <div className="scrub-preview" aria-live="polite">
          <div className="scrub-preview-head">
            <span className="scrub-preview-counter">
              {scrubSentenceIdx + 1} / {segments.length}
            </span>
          </div>
          <div className="scrub-preview-viewport">
            <ul
              className={`scrub-preview-list${animatePreviewScroll ? " smooth" : ""}`}
              style={{ transform: `translate3d(0, ${-previewOffsetPx}px, 0)` }}
            >
              {segments.map((seg, i) => {
                const active = i === scrubSentenceIdx;
                if (!transcriptUnlocked) {
                  const widths = redactedLineWidths(seg.line);
                  return (
                    <li
                      key={`${seg.startMs}-${i}`}
                      ref={(el) => {
                        lineRefs.current[i] = el;
                      }}
                      className={`scrub-preview-item redacted${active ? " active" : ""}`}
                      aria-hidden="true"
                    >
                      <span className="scrub-redacted-bars">
                        {widths.map((width, lineIdx) => (
                          <span
                            key={lineIdx}
                            className="scrub-redacted-bar"
                            style={{ width: `${width}%` }}
                          />
                        ))}
                      </span>
                    </li>
                  );
                }

                const speaker = resolveLocalizedText(seg.speaker, locale);
                return (
                  <li
                    key={`${seg.startMs}-${i}`}
                    ref={(el) => {
                      lineRefs.current[i] = el;
                    }}
                    className={`scrub-preview-item${active ? " active" : ""}`}
                  >
                    {speaker && <span className="scrub-preview-speaker">{speaker}</span>}
                    <p className="scrub-preview-line">{seg.line}</p>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}

      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label={t("surface.seekAudio")}
        aria-valuemin={0}
        aria-valuemax={Math.max(1, Math.round(effectiveDurationMs / 1000))}
        aria-valuenow={Math.round(displayTimeMs / 1000)}
        aria-valuetext={formatAudioTime(displayTimeMs)}
        className={`waveform-track${showBuffering ? " buffering" : ""}${isScrubbingActive ? " active" : ""}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onContextMenu={(event) => event.preventDefault()}
        onKeyDown={handleTrackKeyDown}
      >
        <SpectrumScrubber
          progress={displayRatio}
          playing={isPlaying && !isScrubbingActive}
          active={isActive}
          readSamples={audio.readSpectrumSamples}
        />
        <span
          className={`waveform-thumb${isScrubbingActive ? " visible" : ""}`}
          style={{ left: `${displayRatio * 100}%` }}
          aria-hidden="true"
        />
      </div>

      <div className="player-times" aria-hidden="true">
        <span>{formatAudioTime(displayTimeMs)}</span>
        <span>{formatAudioTime(effectiveDurationMs)}</span>
      </div>

      <div className="player-controls">
        <button
          type="button"
          className={`player-rate${audio.playbackRate !== 1 ? " active" : ""}`}
          onClick={() => audio.setPlaybackRate(nextPlaybackRate(audio.playbackRate))}
          aria-label={t("surface.playbackRate", { rate: rateLabel })}
        >
          {rateLabel}
        </button>

        <button
          type="button"
          className="player-btn"
          onClick={onPrevSentence}
          disabled={!hasSegments}
          aria-label={t("surface.prevSentence")}
        >
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
            <rect x="5" y="5" width="2.2" height="14" rx="1" />
            <path d="M18.5 5.8v12.4a.8.8 0 0 1-1.26.65l-8.8-6.2a.8.8 0 0 1 0-1.3l8.8-6.2a.8.8 0 0 1 1.26.65Z" />
          </svg>
        </button>

        <button
          type="button"
          className={`player-primary${showPlayBlocked ? " blocked" : ""}`}
          onClick={onTogglePlay}
          aria-label={isPlaying ? t("surface.pauseAudio") : t("surface.playAudio")}
        >
          {isPlaying ? (
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
              <rect x="6" y="4.5" width="4.2" height="15" rx="1.4" />
              <rect x="13.8" y="4.5" width="4.2" height="15" rx="1.4" />
            </svg>
          ) : (
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
              <path d="M8 5.2v13.6a.9.9 0 0 0 1.38.76l10.6-6.8a.9.9 0 0 0 0-1.52l-10.6-6.8A.9.9 0 0 0 8 5.2Z" />
            </svg>
          )}
        </button>

        <button
          type="button"
          className="player-btn"
          onClick={onNextSentence}
          disabled={!hasSegments || atLastSentence}
          aria-label={t("surface.nextSentence")}
        >
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
            <rect x="16.8" y="5" width="2.2" height="14" rx="1" />
            <path d="M5.5 5.8v12.4a.8.8 0 0 0 1.26.65l8.8-6.2a.8.8 0 0 0 0-1.3l-8.8-6.2a.8.8 0 0 0-1.26.65Z" />
          </svg>
        </button>

        <button
          type="button"
          className={`player-btn player-transcript${transcriptViewOpen ? " active" : ""}`}
          onClick={onToggleTranscript}
          disabled={!canToggleTranscript}
          aria-pressed={transcriptViewOpen}
          aria-label={transcriptViewOpen ? t("surface.hideTranscript") : t("surface.showTranscript")}
        >
          <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            <rect x="4.5" y="3.5" width="15" height="17" rx="2.5" />
            <line x1="8.5" y1="8.5" x2="15.5" y2="8.5" />
            <line x1="8.5" y1="12" x2="15.5" y2="12" />
            <line x1="8.5" y1="15.5" x2="12.5" y2="15.5" />
          </svg>
        </button>
      </div>
    </div>
  );
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function triggerHaptic(ms: number): void {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(ms);
    }
  } catch {
    // Ignore vibration errors on unsupported platforms.
  }
}
