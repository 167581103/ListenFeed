import assert from "node:assert/strict";
import test from "node:test";
import {
  clearCardLearning,
  loadAllLearningRecords,
  loadAutoAdvance,
  loadLearningRecord,
  loadListeningMode,
  loadPoolCursor,
  recordCardPlayed,
  recordSentenceUnderstood,
  saveAutoAdvance,
  saveListeningMode,
  savePoolCursor,
  toggleHardSentence,
  type StorageLike,
} from "../lib/learning-store";

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

test("learning records track understood sentences, completion, plays, and hard lines", () => {
  const storage = memoryStorage();
  assert.deepEqual(loadLearningRecord("card-1", storage), {
    understoodSentences: [],
    hardSentences: [],
    listeningCompleted: false,
    playCount: 0,
    lastPlayedAt: 0,
    updatedAt: 0,
  });

  const first = recordSentenceUnderstood("card-1", 0, 2, storage, 10);
  assert.deepEqual(first.understoodSentences, [0]);
  assert.equal(first.listeningCompleted, false);

  const duplicate = recordSentenceUnderstood("card-1", 0, 2, storage, 11);
  assert.deepEqual(duplicate.understoodSentences, [0]);
  assert.equal(duplicate.listeningCompleted, false);

  const done = recordSentenceUnderstood("card-1", 1, 2, storage, 12);
  assert.equal(done.listeningCompleted, true);
  assert.equal(done.completedAt, 12);

  const again = recordSentenceUnderstood("card-1", 1, 2, storage, 20);
  assert.equal(again.completedAt, 12);

  const hard = toggleHardSentence("card-1", 1, undefined, storage, 30);
  assert.deepEqual(hard.hardSentences, [1]);
  const forcedOff = toggleHardSentence("card-1", 1, false, storage, 31);
  assert.deepEqual(forcedOff.hardSentences, []);
  const forcedOn = toggleHardSentence("card-1", 0, true, storage, 32);
  assert.deepEqual(forcedOn.hardSentences, [0]);

  const played = recordCardPlayed("card-1", storage, 40);
  assert.equal(played.playCount, 1);
  assert.equal(played.lastPlayedAt, 40);
  assert.equal(recordCardPlayed("card-1", storage, 41).playCount, 2);

  assert.equal(Object.keys(loadAllLearningRecords(storage)).length, 1);
  clearCardLearning("card-1", storage);
  assert.equal(loadLearningRecord("card-1", storage).playCount, 0);
  assert.deepEqual(loadAllLearningRecords(storage), {});
});

test("learning preferences and pool cursors persist independently of card records", () => {
  const storage = memoryStorage();
  assert.equal(loadListeningMode(storage), "dictation");
  assert.equal(loadAutoAdvance(storage), false);
  assert.equal(loadPoolCursor("public:show", storage), null);

  saveListeningMode("word_tiles", storage);
  saveAutoAdvance(true, storage);
  savePoolCursor("public:show", "ep-3", storage);
  savePoolCursor("private:notes", "note-1", storage);

  assert.equal(loadListeningMode(storage), "word_tiles");
  assert.equal(loadAutoAdvance(storage), true);
  assert.equal(loadPoolCursor("public:show", storage), "ep-3");
  assert.equal(loadPoolCursor("private:notes", storage), "note-1");

  saveAutoAdvance(false, storage);
  savePoolCursor("public:show", "", storage);
  assert.equal(loadAutoAdvance(storage), false);
  assert.equal(loadPoolCursor("public:show", storage), null);
  assert.equal(loadPoolCursor("private:notes", storage), "note-1");
});

test("learning storage ignores invalid indexes, corrupt payloads, quota errors, and a missing window", () => {
  const storage = memoryStorage();
  storage.setItem("listenfeed.learning.v1", "{bad");
  assert.deepEqual(loadAllLearningRecords(storage), {});

  storage.setItem(
    "listenfeed.learning.v1",
    JSON.stringify({
      "card-2": {
        understoodSentences: [1, 1, -3, 1.5, "x"],
        hardSentences: [2, 2],
        listeningCompleted: "yes",
        playCount: -4,
        lastPlayedAt: "now",
      },
    }),
  );
  assert.deepEqual(loadLearningRecord("card-2", storage), {
    understoodSentences: [1],
    hardSentences: [2],
    listeningCompleted: false,
    playCount: 0,
    lastPlayedAt: 0,
    updatedAt: 0,
  });

  const skipped = recordSentenceUnderstood("card-2", -1, 3, storage, 99);
  assert.equal(skipped.updatedAt, 0);
  assert.equal(loadLearningRecord("card-2", storage).updatedAt, 0);

  saveListeningMode("nope" as "blind", storage);
  assert.equal(loadListeningMode(storage), "dictation");

  const throwing: StorageLike = {
    getItem: () => null,
    setItem: () => {
      throw new Error("quota");
    },
  };
  assert.equal(recordCardPlayed("card-3", throwing, 5).playCount, 1);
  assert.equal(loadLearningRecord("missing", null).playCount, 0);
  assert.equal(recordSentenceUnderstood("missing", 0, 1, null, 8).listeningCompleted, true);
});
