import assert from "node:assert/strict";
import test from "node:test";
import {
  adjacentSentenceIndex,
  buildWaveformBars,
  formatAudioTime,
  formatPlaybackRate,
  nextPlaybackRate,
  normalizePlaybackRate,
  PLAYBACK_RATES,
  segmentIndexAtTime,
} from "../lib/audio-player";
import type { ListeningSegment } from "../lib/listening-segments";

const sampleSegments: ListeningSegment[] = [
  { line: "First sentence.", startMs: 500, endMs: 3000 },
  { line: "Second sentence.", startMs: 3600, endMs: 7000 },
  { line: "Third sentence.", startMs: 7500, endMs: 11000 },
];

test("nextPlaybackRate cycles through supported speeds", () => {
  let rate: number = PLAYBACK_RATES[0];
  const visited = [rate];
  for (let i = 1; i < PLAYBACK_RATES.length; i += 1) {
    rate = nextPlaybackRate(rate);
    visited.push(rate);
  }
  assert.deepEqual(visited, [...PLAYBACK_RATES]);
  assert.equal(nextPlaybackRate(rate), PLAYBACK_RATES[0]);
  assert.equal(nextPlaybackRate(99), 1);
});

test("normalizePlaybackRate falls back to 1x for unsupported values", () => {
  assert.equal(normalizePlaybackRate(1.25), 1.25);
  assert.equal(normalizePlaybackRate(0.75), 0.75);
  assert.equal(normalizePlaybackRate(1.1), 1);
  assert.equal(normalizePlaybackRate("1.5"), 1);
  assert.equal(normalizePlaybackRate(NaN), 1);
});

test("formatPlaybackRate formats integer and decimal rates consistently", () => {
  assert.equal(formatPlaybackRate(0.75), "0.75x");
  assert.equal(formatPlaybackRate(1), "1.0x");
  assert.equal(formatPlaybackRate(1.25), "1.25x");
  assert.equal(formatPlaybackRate(1.5), "1.5x");
  assert.equal(formatPlaybackRate(2), "2.0x");
});

test("formatAudioTime renders mm:ss and handles hours or invalid input", () => {
  assert.equal(formatAudioTime(-500), "00:00");
  assert.equal(formatAudioTime(0), "00:00");
  assert.equal(formatAudioTime(9_900), "00:09");
  assert.equal(formatAudioTime(199_000), "03:19");
  assert.equal(formatAudioTime(3_661_000), "1:01:01");
});

test("segmentIndexAtTime maps timestamps including silence gaps and bounds", () => {
  assert.equal(segmentIndexAtTime([], 1000), -1);
  assert.equal(segmentIndexAtTime(sampleSegments, 0), 0);
  assert.equal(segmentIndexAtTime(sampleSegments, 500), 0);
  assert.equal(segmentIndexAtTime(sampleSegments, 2900), 0);
  // Silent gap between segment 0 and segment 1 stays on segment 0.
  assert.equal(segmentIndexAtTime(sampleSegments, 3300), 0);
  assert.equal(segmentIndexAtTime(sampleSegments, 3600), 1);
  assert.equal(segmentIndexAtTime(sampleSegments, 9000), 2);
  assert.equal(segmentIndexAtTime(sampleSegments, 99_000), 2);
});

test("adjacentSentenceIndex moves backward and forward within bounds", () => {
  assert.equal(adjacentSentenceIndex([], 0, 1), -1);
  assert.equal(adjacentSentenceIndex(sampleSegments, 0, -1), 0);
  assert.equal(adjacentSentenceIndex(sampleSegments, 1, -1), 0);
  assert.equal(adjacentSentenceIndex(sampleSegments, 1, 1), 2);
  assert.equal(adjacentSentenceIndex(sampleSegments, 2, 1), 2);
});

test("buildWaveformBars is deterministic and quiets gaps between sentences", () => {
  const first = buildWaveformBars("card-42", sampleSegments, 12_000, 48);
  const second = buildWaveformBars("card-42", sampleSegments, 12_000, 48);
  assert.deepEqual(first, second);
  assert.equal(first.length, 48);
  for (const h of first) {
    assert.ok(h >= 0.14 && h <= 1, `unexpected bar height ${h}`);
  }
  // Bar at 0..250ms is before the first sentence (starts at 500ms) -> quiet bar.
  assert.ok(first[0] <= 0.25);
});
