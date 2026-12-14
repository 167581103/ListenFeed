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

function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function nextRandom(state: { value: number }): number {
  state.value = (Math.imul(state.value, 1664525) + 1013904223) >>> 0;
  return state.value / 0xffffffff;
}

/**
 * Builds deterministic normalized waveform bar heights (0.14..1.0) aligned
 * with sentence timestamps so pauses between sentences read naturally as
 * quieter valleys on the scrubber.
 */
export function buildWaveformBars(
  seed: string,
  segments: ListeningSegment[],
  durationMs: number,
  count = 56,
): number[] {
  const safeCount = Math.max(12, Math.trunc(count));
  const rng = { value: hashSeed(seed || "listenfeed") || 1 };
  const bars: number[] = [];

  for (let i = 0; i < safeCount; i += 1) {
    const centerMs = durationMs > 0 ? ((i + 0.5) / safeCount) * durationMs : -1;
    const activeSegment =
      centerMs >= 0
        ? segments.find((seg) => centerMs >= seg.startMs && centerMs <= seg.endMs)
        : undefined;

    const r1 = nextRandom(rng);
    const r2 = nextRandom(rng);
    const phraseWave = 0.5 + 0.5 * Math.sin(i * 0.65 + r2 * 1.4);

    if (segments.length > 0 && durationMs > 0) {
      if (!activeSegment) {
        // Silent pause between sentences: compact dot-like bar
        bars.push(roundHeight(0.14 + r1 * 0.1));
      } else {
        const span = Math.max(1, activeSegment.endMs - activeSegment.startMs);
        const rel = (centerMs - activeSegment.startMs) / span;
        const envelope = Math.sin(Math.min(1, Math.max(0, rel)) * Math.PI);
        const height = 0.24 + (0.35 + 0.65 * envelope) * (0.28 + 0.44 * r1 + 0.28 * phraseWave);
        bars.push(roundHeight(height));
      }
    } else {
      const height = 0.2 + 0.5 * r1 + 0.3 * phraseWave;
      bars.push(roundHeight(height));
    }
  }

  return bars;
}

function roundHeight(value: number): number {
  const clamped = Math.min(1, Math.max(0.14, value));
  return Math.round(clamped * 1000) / 1000;
}
