import assert from "node:assert/strict";
import test from "node:test";
import { toPublishableItem, transcriptLineI18n } from "../lib/published-item";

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

test("task-free composite notes come from presentation.notes", () => {
  const item = toPublishableItem(
    row({
      template_id: "composite",
      learning_mode: "sentence-listening",
      question: "stored question",
      card_data: {
        title: "News",
        presentation: { kind: "article", notes: "from presentation", blocks: [] },
        tasks: [],
      },
      explanation: "from column",
    }),
  );
  assert.equal(item.question, "News");
  assert.equal(item.notes, "from presentation");
});

test("composite cards preserve localized notes and transcript i18n while falling back to en for question", () => {
  const data = {
    title: { en: "Cafe", "zh-CN": "咖啡馆", ja: "カフェ" },
    presentation: {
      kind: "dialogue",
      notes: { en: "Ordering coffee.", "zh-CN": "点单笔记。", ja: "注文メモ。" },
    },
    tasks: [],
  };
  const item = toPublishableItem(
    row({
      template_id: "composite",
      learning_mode: "quiz",
      card_data: data,
      transcript: [
        {
          speaker: "Customer",
          line: "Coffee, please.",
          translation: "Coffee, please.",
          terms: ["please"],
          i18n: {
            speaker: { en: "Customer", "zh-CN": "顾客", ja: "客" },
            translation: { en: "Coffee, please.", "zh-CN": "请给我咖啡。", ja: "コーヒーをお願いします。" },
            terms: { en: ["please"], "zh-CN": ["please：请"] },
          },
          startMs: 0,
          endMs: 1200,
        },
      ],
    }),
  );
  assert.equal(item.question, "Cafe");
  assert.deepEqual(item.notes, { en: "Ordering coffee.", "zh-CN": "点单笔记。", ja: "注文メモ。" });
  assert.deepEqual(item.transcript[0].speaker, { en: "Customer", "zh-CN": "顾客", ja: "客" });
  assert.deepEqual(item.transcript[0].translation, {
    en: "Coffee, please.",
    "zh-CN": "请给我咖啡。",
    ja: "コーヒーをお願いします。",
  });
  assert.deepEqual(item.transcript[0].terms, { en: ["please"], "zh-CN": ["please：请"] });
  assert.equal("i18n" in item.transcript[0], false);
});

test("transcript challenge round-trips through transcript_lines.i18n", () => {
  const challenge = {
    target: "天気",
    tip: { en: "weather", "zh-CN": "天气" },
    choices: ["天気", "気候", "気温"],
  };
  const payload = transcriptLineI18n({
    speaker: "A",
    line: "今日はいい天気です",
    challenge,
  });
  assert.deepEqual(payload?.challenge, challenge);

  const item = toPublishableItem(
    row({
      transcript: [
        {
          speaker: "A",
          line: "今日はいい天気です",
          i18n: { challenge },
        },
      ],
    }),
  );
  assert.deepEqual(item.transcript[0].challenge, challenge);
  assert.equal("i18n" in item.transcript[0], false);
});

test("a malformed transcript challenge is omitted", () => {
  const item = toPublishableItem(
    row({
      transcript: [
        {
          speaker: "A",
          line: "今日はいい天気です",
          i18n: { challenge: { target: "雨" } },
        },
      ],
    }),
  );
  assert.equal(item.transcript[0].challenge, undefined);
});
