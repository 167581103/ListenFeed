import type { ListeningSegment } from "./listening-segments";

export const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;
export type PlaybackRate = (typeof PLAYBACK_RATES)[number];

export function nextPlaybackRate(current: number): PlaybackRate {
  const index = PLAYBACK_RATES.findIndex((rate) => Math.abs(rate - current) < 0.01);
  if (index < 0) return 1;
  return PLAYBACK_RATES[(index + 1) % PLAYBACK_RATES.length];
}

export function normalizePlaybackRate(value: unknown): PlaybackRate {
  if (typeof value !== "number" || !Number.isFinite(value)) return 1;
  const match = PLAYBACK_RATES.find((rate) => Math.abs(rate - value) < 0.01);
  return match ?? 1;
}

export function formatPlaybackRate(rate: number): string {
  const rounded = Math.round(rate * 100) / 100;
  if (Number.isInteger(rounded)) return `${rounded.toFixed(1)}x`;
  return `${rounded}x`;
}

export function formatAudioTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "00:00";
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  if (hours > 0) return `${hours}:${mm}:${ss}`;
  return `${mm}:${ss}`;
}

/**
 * Finds the sentence index active at `timeMs`.
 *
 * When `timeMs` falls inside a silent gap between two sentences, returns the
 * sentence that just ended so scrubbing and back/forward navigation stay stable.
 */
export function segmentIndexAtTime(segments: ListeningSegment[], timeMs: number): number {
  if (segments.length === 0) return -1;
  const clamped = Number.isFinite(timeMs) ? Math.max(0, timeMs) : 0;

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (clamped < seg.startMs) {
      return i === 0 ? 0 : i - 1;
    }
    if (clamped <= seg.endMs) {
      return i;
    }
  }
  return segments.length - 1;
}

export function adjacentSentenceIndex(
  segments: ListeningSegment[],
  currentIndex: number,
  direction: -1 | 1,
): number {
  if (segments.length === 0) return -1;
  const safeCurrent = Math.min(Math.max(0, currentIndex), segments.length - 1);
  return Math.min(Math.max(0, safeCurrent + direction), segments.length - 1);
}

/**
 * Estimates 1..3 redacted placeholder bar widths (in %) proportional to the
 * visual length of a sentence so locked scrub previews reflect sentence rhythm
 * without revealing any characters.
 */
export function redactedLineWidths(text: string): number[] {
  const trimmed = text.trim();
  if (!trimmed) return [42];

  let visualLen = 0;
  for (const ch of trimmed) {
    const code = ch.codePointAt(0) ?? 0;
    const isWide =
      (code >= 0x3000 && code <= 0x9fff) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xff00 && code <= 0xffef);
    visualLen += isWide ? 1.7 : 1;
  }

  const lineCapacity = 34;
  if (visualLen <= lineCapacity) {
    return [Math.round(clamp(28 + (visualLen / lineCapacity) * 64, 34, 92))];
  }
  if (visualLen <= lineCapacity * 2) {
    const rem = visualLen - lineCapacity;
    return [94, Math.round(clamp(22 + (rem / lineCapacity) * 68, 28, 90))];
  }
  const rem = Math.min(lineCapacity, visualLen - lineCapacity * 2);
  return [95, 90, Math.round(clamp(20 + (rem / lineCapacity) * 64, 26, 84))];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
