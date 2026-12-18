import { test } from "node:test";
import assert from "node:assert/strict";
import { orderSequentialPool, pickNext, pickNextInteractive, sequentialStartIndex, type SeenMap } from "../lib/feed-select";
import type { PublishedItem } from "../lib/feed-types";
import type { CardLearningRecord } from "../lib/learning-store";

function mk(id: string, seq: number): PublishedItem {
  return {
    id,
    seq,
    version: 1,
    question: `q-${id}`,
    options: [{ id: "a", label: "a" }],
    answerId: "a",
    transcript: [],
    durationMs: 1000,
    audio: { webm: `/audio/${id}.webm`, mp3: `/audio/${id}.mp3` },
  };
}

const pool = [mk("a", 1), mk("b", 2), mk("c", 3)];

test("unseen-first returns the freshest (highest seq) unseen item", () => {
  const res = pickNext(pool, {}, new Set(), [], false);
  assert.equal(res.kind, "item");
  if (res.kind === "item") {
    assert.equal(res.item.id, "c");
    assert.equal(res.cycle, false);
  }
});

test("skips items already queued in the buffer", () => {
  const res = pickNext(pool, {}, new Set(["c"]), [], false);
  assert.equal(res.kind, "item");
  if (res.kind === "item") assert.equal(res.item.id, "b");
});

test("asks for more pages when unseen exhausted but pages remain", () => {
  const seen: SeenMap = { a: { t: 1 }, b: { t: 2 }, c: { t: 3 } };
  const res = pickNext(pool, seen, new Set(), [], true);
  assert.equal(res.kind, "need-more");
});

test("cycles least-recently-seen first when everything is seen", () => {
  const seen: SeenMap = { a: { t: 300 }, b: { t: 100 }, c: { t: 200 } };
  const res = pickNext(pool, seen, new Set(), [], false);
  assert.equal(res.kind, "item");
  if (res.kind === "item") {
    assert.equal(res.item.id, "b"); // smallest t = longest since seen
    assert.equal(res.cycle, true);
  }
});

test("avoids replaying the most recently shown items back-to-back", () => {
  const seen: SeenMap = { a: { t: 300 }, b: { t: 100 }, c: { t: 200 } };
  // b is least-recent but was just shown; expect the next least-recent (c).
  const res = pickNext(pool, seen, new Set(), ["c", "b"], false, { avoidRecent: 2 });
  assert.equal(res.kind, "item");
  if (res.kind === "item") assert.equal(res.item.id, "a");
});

test("single-item library keeps cycling (stays scrollable) even when just shown", () => {
  const one = [mk("solo", 1)];
  const seen: SeenMap = { solo: { t: 100 } };
  // Item is seen, in the buffer (queued) and the most recent — must still repeat.
  const res = pickNext(one, seen, new Set(["solo"]), ["solo"], false);
  assert.equal(res.kind, "item");
  if (res.kind === "item") {
    assert.equal(res.item.id, "solo");
    assert.equal(res.cycle, true);
  }
});

test("returns none for an empty pool", () => {
  const res = pickNext([], {}, new Set(), [], false);
  assert.equal(res.kind, "none");
});

function learning(partial: Partial<CardLearningRecord> = {}): CardLearningRecord {
  return {
    understoodSentences: [],
    hardSentences: [],
    listeningCompleted: false,
    playCount: 0,
    lastPlayedAt: 0,
    updatedAt: 0,
    ...partial,
  };
}

test("orderSequentialPool sorts by seq and keeps episodes before the resume cursor", () => {
  const episodes = [mk("c", 3), mk("a", 1), mk("b", 2)];
  const ordered = orderSequentialPool(episodes, "b");
  assert.deepEqual(ordered.map((item) => item.id), ["a", "b", "c"]);
  assert.equal(sequentialStartIndex(ordered, "b"), 1);
  assert.equal(sequentialStartIndex(ordered, "missing"), 0);
  assert.equal(sequentialStartIndex(ordered, null), 0);
});

test("pickNextInteractive prefers unseen unfinished cards, then hard cards, then pickNext", () => {
  const seen: SeenMap = { a: { t: 1 }, b: { t: 2 }, c: { t: 3 } };
  const records = {
    a: learning({ listeningCompleted: false, playCount: 1 }),
    b: learning({ hardSentences: [1], listeningCompleted: true, playCount: 2 }),
    c: learning({ listeningCompleted: true, playCount: 3 }),
  };
  const hardFirst = pickNextInteractive(pool, records, seen, new Set(), [], false);
  assert.equal(hardFirst.kind, "item");
  if (hardFirst.kind === "item") {
    assert.equal(hardFirst.item.id, "b");
    assert.equal(hardFirst.cycle, true);
  }

  const unseen = pickNextInteractive(
    pool,
    {
      a: learning({ listeningCompleted: true, playCount: 1 }),
      b: learning({ hardSentences: [1], listeningCompleted: true, playCount: 2 }),
      c: learning(),
    },
    { a: { t: 1 }, b: { t: 2 } },
    new Set(),
    [],
    false,
  );
  assert.equal(unseen.kind, "item");
  if (unseen.kind === "item") {
    assert.equal(unseen.item.id, "c");
    assert.equal(unseen.cycle, false);
  }

  const finished = {
    a: learning({ listeningCompleted: true }),
    b: learning({ listeningCompleted: true }),
    c: learning({ listeningCompleted: true }),
  };
  const fallback = pickNextInteractive(pool, finished, seen, new Set(), [], false);
  assert.equal(fallback.kind, "item");
  if (fallback.kind === "item") {
    assert.equal(fallback.item.id, "a");
    assert.equal(fallback.cycle, true);
  }
});
