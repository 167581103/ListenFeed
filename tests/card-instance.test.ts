import assert from "node:assert/strict";
import test from "node:test";
import { toCardInstance } from "../lib/card-instance";
import type { PublishedItem } from "../lib/feed-types";

function item(partial: Partial<PublishedItem>): PublishedItem {
  return {
    id: "sample",
    seq: 1,
    version: 1,
    question: "Question",
    options: [
      { id: "a", label: "A" },
      { id: "b", label: "B" },
    ],
    answerId: "b",
    transcript: [],
    durationMs: 1000,
    audio: { webm: "/a.webm", mp3: "/a.mp3" },
    ...partial,
  };
}

test("quiz items use the choice template and keep answer data in the card json", () => {
  const card = toCardInstance(item({}));
  assert.equal(card.templateId, "choice");
  assert.equal(card.templateVersion, 1);
  assert.equal(card.data.title, "Question");
  assert.equal(card.data.answerId, "b");
  assert.equal((card.data.options as { id: string }[]).length, 2);
});

test("a snapshot that already names its template is not projected again", () => {
  const card = toCardInstance(
    item({
      templateId: "composite",
      templateVersion: 1,
      data: { title: "Direct", presentation: { kind: "article", blocks: [] }, tasks: [] },
      audio: { mp3: "/only.mp3" },
    }),
  );
  assert.equal(card.templateId, "composite");
  assert.equal(card.data.title, "Direct");
  assert.equal(card.audio.webm, undefined);
});

test("legacy read snapshots are projected into task-free composite cards", () => {
  const card = toCardInstance(
    item({
      templateId: "read",
      templateVersion: 1,
      data: {
        title: "Legacy Read",
        blocks: [
          { speaker: "A", text: "Hello" },
          { speaker: "B", text: "Hi" },
        ],
        notes: "note",
      },
      options: [],
      answerId: "",
      transcript: [],
    }),
  );
  assert.equal(card.templateId, "composite");
  const presentation = card.data.presentation as { kind: string; blocks: { text: string }[]; notes: string };
  assert.equal(presentation.kind, "dialogue");
  assert.equal(presentation.blocks.length, 2);
  assert.equal(presentation.notes, "note");
  assert.deepEqual(card.data.tasks, []);
});

test("sentence items project into task-free composite cards reusing transcript", () => {
  const card = toCardInstance(
    item({
      learningMode: "sentence-listening",
      options: [],
      answerId: "",
      notes: "notes",
      transcript: [
        { speaker: "A", line: "line", translation: "译", terms: ["词"] },
      ],
    }),
  );
  assert.equal(card.templateId, "composite");
  const presentation = card.data.presentation as { kind: string; blocks: unknown[]; notes: string };
  assert.equal(presentation.kind, "article");
  assert.deepEqual(presentation.blocks, []);
  assert.equal(presentation.notes, "notes");
  assert.deepEqual(card.data.tasks, []);
  assert.equal(card.transcript[0].line, "line");
});

test("composite snapshots pass their data and transcript through", () => {
  const data = {
    title: "Mix",
    presentation: { kind: "dialogue" },
    tasks: [{ id: "q", kind: "single_choice" }],
  };
  const transcript = [{ speaker: "A", line: "Hello", translation: "你好" }];
  const card = toCardInstance(
    item({
      templateId: "composite",
      templateVersion: 1,
      question: "Projected question",
      data,
      transcript,
      options: [
        { id: "a", label: "A" },
        { id: "b", label: "B" },
      ],
      answerId: "a",
    }),
  );
  assert.equal(card.templateId, "composite");
  assert.equal(card.templateVersion, 1);
  assert.equal(card.data, data);
  assert.equal(card.data.title, "Mix");
  assert.deepEqual(card.transcript, transcript);
});
