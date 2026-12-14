import assert from "node:assert/strict";
import test from "node:test";
import {
  clearPracticeState,
  loadPracticeState,
  savePracticeState,
  type StorageLike,
} from "../lib/practice-store";

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

test("practice state saves, loads, and clears per card", () => {
  const storage = memoryStorage();
  assert.equal(loadPracticeState("card-1", storage), null);

  savePracticeState(
    "card-1",
    {
      step: 1,
      grades: { location: true, arrival: false },
      answers: {
        location: { kind: "single_choice", choice: "a" },
        arrival: { kind: "cloze", picks: { when: "今朝", action: "予約" } },
      },
      locks: { location: true, arrival: true },
      unlockedEarly: false,
    },
    storage,
    1000,
  );

  const loaded = loadPracticeState("card-1", storage);
  assert.deepEqual(loaded, {
    step: 1,
    grades: { location: true, arrival: false },
    answers: {
      location: { kind: "single_choice", choice: "a" },
      arrival: { kind: "cloze", picks: { when: "今朝", action: "予約" } },
    },
    locks: { location: true, arrival: true },
    unlockedEarly: false,
    updatedAt: 1000,
  });

  clearPracticeState("card-1", storage);
  assert.equal(loadPracticeState("card-1", storage), null);
});

test("practice state ignores corrupted storage entries", () => {
  const storage = memoryStorage();
  storage.setItem("listenfeed.practice.v1", "{bad-json");
  assert.equal(loadPracticeState("card-1", storage), null);

  storage.setItem(
    "listenfeed.practice.v1",
    JSON.stringify({
      "card-2": {
        step: -3,
        grades: { a: true, b: "invalid" },
        answers: {
          a: { kind: "single_choice", choice: "x" },
          bad: { kind: "unknown", value: 1 },
        },
        locks: { a: true, b: false },
        unlockedEarly: "yes",
      },
    }),
  );

  assert.deepEqual(loadPracticeState("card-2", storage), {
    step: 0,
    grades: { a: true },
    answers: { a: { kind: "single_choice", choice: "x" } },
    locks: { a: true },
    unlockedEarly: false,
    updatedAt: 0,
  });
});

test("practice store prunes oldest cards when over capacity", () => {
  const storage = memoryStorage();
  for (let i = 0; i <= 505; i += 1) {
    savePracticeState(
      `card-${i}`,
      { step: 0, grades: { q: true }, answers: {}, locks: { q: true }, unlockedEarly: false },
      storage,
      i,
    );
  }
  assert.equal(loadPracticeState("card-0", storage), null);
  assert.ok(loadPracticeState("card-505", storage) !== null);
});
