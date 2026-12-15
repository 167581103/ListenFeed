import assert from "node:assert/strict";
import test from "node:test";
import { mixToMono, slicePcmWindow } from "../lib/spectrum-pcm";

test("mixToMono returns mono input directly and averages multi-channel buffers", () => {
  const empty = mixToMono([]);
  assert.equal(empty.length, 0);

  const mono = new Float32Array([0.25, -0.5, 0.75]);
  assert.equal(mixToMono([mono]), mono);

  const left = new Float32Array([1, -0.5, 0.25]);
  const right = new Float32Array([0, 0.5, 0.75]);
  const mixed = mixToMono([left, right]);
  assert.deepEqual(Array.from(mixed), [0.5, 0, 0.5]);
});

test("slicePcmWindow slices trailing samples at currentTimeSec and pads boundaries with zeros", () => {
  const samples = new Float32Array([1, 2, 3, 4, 5, 6, 7, 8]);
  const target = new Float32Array(4);

  // Mid-track: currentTimeSec = 0.6 at 10 Hz -> endIndex = 6 -> samples [2, 3, 4, 5] -> values [3, 4, 5, 6]
  assert.equal(slicePcmWindow(samples, 10, 0.6, target), 10);
  assert.deepEqual(Array.from(target), [3, 4, 5, 6]);

  // Start of track: endIndex = 2 -> leading zeros [0, 0, 1, 2]
  assert.equal(slicePcmWindow(samples, 10, 0.2, target), 10);
  assert.deepEqual(Array.from(target), [0, 0, 1, 2]);

  // Partially past end: endIndex = 10 -> [7, 8, 0, 0]
  assert.equal(slicePcmWindow(samples, 10, 1.0, target), 10);
  assert.deepEqual(Array.from(target), [7, 8, 0, 0]);

  // Fully past end: silence
  assert.equal(slicePcmWindow(samples, 10, 2.0, target), 10);
  assert.deepEqual(Array.from(target), [0, 0, 0, 0]);

  // Invalid inputs return null
  assert.equal(slicePcmWindow(new Float32Array(0), 10, 0.5, target), null);
  assert.equal(slicePcmWindow(samples, 0, 0.5, target), null);
  assert.equal(slicePcmWindow(samples, 10, -1, target), null);
});
