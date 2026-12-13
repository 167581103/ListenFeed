import assert from "node:assert/strict";
import test from "node:test";
import { toPublishableItem } from "../lib/published-item";

function row(partial: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "card-1",
    seq: 3,
    version: 1,
    question: "fallback question",
    explanation: "",
    content_hash: "abc",
    duration_ms: 1000,
    webm_byte_size: null,
    learning_mode: "quiz",
    visibility: "public",
    template_version: 1,
    options: [],
    answer_id: "",
    transcript: [{ speaker: "A", line: "line" }],
    tag_slugs: [],
    ...partial,
  };
}

test("composite cards keep title, presentation notes, and data", () => {
  const data = {
    title: "Cafe",
    presentation: { kind: "dialogue", notes: "点单", blocks: [{ text: "Coffee." }] },
    tasks: [{ id: "q" }],
  };
  const item = toPublishableItem(
    row({
      template_id: "composite",
      learning_mode: "quiz",
      card_data: data,
      explanation: "点单",
    }),
  );
  assert.equal(item.question, "Cafe");
  assert.equal(item.notes, "点单");
  assert.equal(item.templateId, "composite");
  assert.deepEqual(item.data, data);
  assert.equal(item.transcript[0].line, "line");
});

test("read notes still come from the top-level card field", () => {
  const item = toPublishableItem(
    row({
      template_id: "read",
      learning_mode: "sentence-listening",
      question: "stored question",
      card_data: { title: "News", notes: "from data", blocks: [] },
      explanation: "from column",
    }),
  );
  assert.equal(item.question, "News");
  assert.equal(item.notes, "from data");
});
