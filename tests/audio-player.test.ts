import assert from "node:assert/strict";
import test from "node:test";
import {
  adjacentSentenceIndex,
  formatAudioTime,
  formatPlaybackRate,
  nextPlaybackRate,
  normalizePlaybackRate,
  PLAYBACK_RATES,
  redactedLineWidths,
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

test("redactedLineWidths scales bar count and width with sentence length", () => {
  const shortBars = redactedLineWidths("Sounds good.");
  const mediumBars = redactedLineWidths(
    "Feb 10 works for design, as long as the copy is in by the end of January.",
  );
  const longBars = redactedLineWidths(
    "We should review the quarterly breakdown with finance first, confirm all deliverables with design, and lock the schedule before Friday afternoon.",
  );

  assert.equal(shortBars.length, 1);
  assert.equal(mediumBars.length, 3);
  assert.equal(longBars.length, 3);
  for (const w of [...shortBars, ...mediumBars, ...longBars]) {
    assert.ok(w >= 26 && w <= 96, `unexpected bar width ${w}`);
  }
});
