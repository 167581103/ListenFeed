import assert from "node:assert/strict";
import test from "node:test";
import type { PublishedItem } from "../lib/feed-types";
import type { CardLearningRecord } from "../lib/learning-store";
import {
  filterSmartPoolItems,
  isSmartPoolSlug,
  smartPoolDefaultAutoAdvance,
  smartPoolMode,
} from "../lib/smart-pools";

function item(id: string, seq: number): PublishedItem {
  return {
    id,
    seq,
    version: 1,
    question: id,
    options: [],
    answerId: "",
    transcript: [],
    durationMs: 1000,
    audio: { mp3: `/audio/${id}.mp3` },
  };
}

function record(partial: Partial<CardLearningRecord> = {}): CardLearningRecord {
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

const items = [item("a", 1), item("b", 2), item("c", 3)];

test("smart pool slugs map to a playback mode and an auto-advance default", () => {
  assert.equal(isSmartPoolSlug("@challenge"), true);
  assert.equal(isSmartPoolSlug("@ambient"), true);
  assert.equal(isSmartPoolSlug("@review"), true);
  assert.equal(isSmartPoolSlug("daily"), false);
  assert.equal(smartPoolMode("@challenge"), "interactive");
  assert.equal(smartPoolMode("@review"), "interactive");
  assert.equal(smartPoolMode("@ambient"), "recommended");
  assert.equal(smartPoolDefaultAutoAdvance("@ambient"), true);
  assert.equal(smartPoolDefaultAutoAdvance("@challenge"), false);
  assert.equal(smartPoolDefaultAutoAdvance("@review"), false);
});

test("smart pools filter challenge, ambient, and review from learning records", () => {
  const records = {
    a: record({ listeningCompleted: true, playCount: 2, updatedAt: 30 }),
    b: record({ understoodSentences: [0], playCount: 1, hardSentences: [0, 1], updatedAt: 10 }),
    c: record(),
  };

  assert.deepEqual(
    filterSmartPoolItems("@challenge", items, records).map((entry) => entry.id),
    ["c", "b"],
  );
  assert.deepEqual(
    filterSmartPoolItems("@ambient", items, records).map((entry) => entry.id),
    ["a", "b"],
  );
  assert.deepEqual(
    filterSmartPoolItems("@review", items, records).map((entry) => entry.id),
    ["b"],
  );

  const allDone = {
    a: record({ listeningCompleted: true, updatedAt: 3 }),
    b: record({ listeningCompleted: true, hardSentences: [0], updatedAt: 2 }),
    c: record({ listeningCompleted: true, hardSentences: [0, 1], updatedAt: 9 }),
  };
  assert.deepEqual(
    filterSmartPoolItems("@challenge", items, allDone).map((entry) => entry.id),
    ["a", "b", "c"],
  );
  assert.deepEqual(
    filterSmartPoolItems("@review", items, allDone).map((entry) => entry.id),
    ["c", "b"],
  );
});
