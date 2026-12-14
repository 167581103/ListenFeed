import assert from "node:assert/strict";
import test from "node:test";
import { templateCatalog, validateTemplateData } from "../lib/template-schemas";

test("choice data requires a matching answer", () => {
  const result = validateTemplateData("choice", 1, {
    title: "Where?",
    options: [
      { id: "a", label: "Cafe" },
      { id: "b", label: "Station" },
    ],
    answerId: "nope",
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.ok(result.errors.some((error) => error.path === "data.answerId"));
});

test("read data normalizes missing terms", () => {
  const result = validateTemplateData("read", 1, {
    title: "News",
    blocks: [{ text: "今日のニュースです。", translation: "今天的新闻。" }],
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    const blocks = result.data.blocks as { terms: string[] }[];
    assert.deepEqual(blocks[0].terms, []);
  }
});

function choiceTask(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    kind: "single_choice",
    prompt: "Where?",
    options: [
      { id: "a", label: "Cafe" },
      { id: "b", label: "Station" },
    ],
    answerId: "a",
    ...extra,
  };
}

function clozeTask(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    kind: "cloze",
    prompt: "Fill in.",
    segments: [
      { type: "text", value: "Coffee, " },
      { type: "blank", id: `${id}-blank`, answer: "please", choices: ["please", "station"] },
    ],
    ...extra,
  };
}

test("composite brief defaults to empty blocks and tasks", () => {
  const result = validateTemplateData("composite", 1, {
    title: "Hello",
    extra: true,
    presentation: { kind: "brief", summary: "A short lead.", unused: 1 },
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(Object.keys(result.data).sort(), ["presentation", "tasks", "title"]);
  assert.deepEqual(result.data.presentation, {
    kind: "brief",
    summary: "A short lead.",
    blocks: [],
  });
  assert.deepEqual(result.data.tasks, []);
});

test("composite normalizes both task kinds and allows transcript-only dialogue", () => {
  const result = validateTemplateData("composite", 1, {
    title: "Ordering coffee",
    presentation: {
      kind: "dialogue",
      notes: "点单",
      extra: 1,
    },
    tasks: [choiceTask("where", { evidenceSentenceIndex: 0, hint: "nope" }), clozeTask("order")],
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const presentation = result.data.presentation as { kind: string; blocks: unknown[]; notes: string };
  assert.equal(presentation.kind, "dialogue");
  assert.deepEqual(presentation.blocks, []);
  assert.equal(presentation.notes, "点单");
  assert.equal("extra" in (presentation as object), false);
  const tasks = result.data.tasks as { id: string; kind: string; revealMode: string; revealRatio: number; hint?: string }[];
  assert.equal(tasks[0].revealMode, "at_ratio");
  assert.equal(tasks[0].revealRatio, 0.68);
  assert.equal(tasks[0].hint, undefined);
  assert.equal(tasks[1].kind, "cloze");
  assert.equal(tasks[1].revealMode, "before");
});

test("composite rejects kinds outside the whitelist", () => {
  const result = validateTemplateData("composite", 1, {
    title: "T",
    presentation: { kind: "speech" },
    tasks: [{ id: "t", kind: "dictation", prompt: "Say it" }],
  });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.errors.some((error) => error.path === "data.presentation.kind"));
  assert.ok(result.errors.some((error) => error.path === "data.tasks.0.kind"));
});

test("composite tasks are capped at 3", () => {
  const result = validateTemplateData("composite", 1, {
    title: "T",
    presentation: { kind: "article" },
    tasks: [choiceTask("a"), choiceTask("b"), choiceTask("c"), choiceTask("d")],
  });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.ok(result.errors.some((error) => error.path === "data.tasks" && error.message.includes("3")));
});

test("composite collects choice, cloze, and duplicate-id errors together", () => {
  const result = validateTemplateData("composite", 1, {
    title: " ",
    presentation: { kind: "dialogue", blocks: [{ text: "" }] },
    tasks: [
      {
        id: "same",
        kind: "single_choice",
        prompt: "",
        revealMode: "during",
        revealRatio: 2,
        evidenceSentenceIndex: -1,
        options: [{ id: "a", label: "Only" }, { id: "a", label: "Again" }],
        answerId: "missing",
      },
      {
        id: "same",
        kind: "cloze",
        prompt: "Fill",
        segments: [
          { type: "text", value: "x" },
          { type: "blank", id: "b", answer: "yes", choices: ["no"] },
          { type: "blank", id: "b", answer: "", choices: ["yes", "yes", "no"] },
          { type: "other" },
        ],
      },
    ],
  });
  assert.equal(result.ok, false);
  if (result.ok) return;
  const paths = result.errors.map((error) => error.path);
  for (const path of [
    "data.title",
    "data.presentation.blocks.0.text",
    "data.tasks.0.prompt",
    "data.tasks.0.revealMode",
    "data.tasks.0.revealRatio",
    "data.tasks.0.evidenceSentenceIndex",
    "data.tasks.0.options.1.id",
    "data.tasks.0.answerId",
    "data.tasks.1.id",
    "data.tasks.1.segments.1.choices",
    "data.tasks.1.segments.2.id",
    "data.tasks.1.segments.2.answer",
    "data.tasks.1.segments.2.choices.1",
    "data.tasks.1.segments.3.type",
  ]) {
    assert.ok(paths.includes(path), path);
  }
});

test("composite cloze rejects a missing answer and too many blanks", () => {
  const missing = validateTemplateData("composite", 1, {
    title: "T",
    presentation: { kind: "brief" },
    tasks: [
      clozeTask("gap", {
        segments: [{ type: "blank", id: "b", answer: "please", choices: ["thanks", "station"] }],
      }),
    ],
  });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.ok(missing.errors.some((error) => error.path === "data.tasks.0.segments.0.choices"));

  const blanks = Array.from({ length: 6 }, (_, index) => ({
    type: "blank",
    id: `b${index}`,
    answer: "please",
    choices: ["please", "station"],
  }));
  const tooMany = validateTemplateData("composite", 1, {
    title: "T",
    presentation: { kind: "brief" },
    tasks: [clozeTask("gap", { segments: blanks })],
  });
  assert.equal(tooMany.ok, false);
  if (!tooMany.ok) {
    assert.ok(tooMany.errors.some((error) => error.path === "data.tasks.0.segments" && error.message.includes("1 to 5")));
  }
});

test("composite single_choice options stay between 2 and 6", () => {
  const one = validateTemplateData("composite", 1, {
    title: "T",
    presentation: { kind: "brief" },
    tasks: [choiceTask("q", { options: [{ id: "a", label: "A" }], answerId: "a" })],
  });
  assert.equal(one.ok, false);
  if (!one.ok) assert.ok(one.errors.some((error) => error.path === "data.tasks.0.options"));

  const seven = Array.from({ length: 7 }, (_, index) => ({ id: `o${index}`, label: `L${index}` }));
  const many = validateTemplateData("composite", 1, {
    title: "T",
    presentation: { kind: "brief" },
    tasks: [choiceTask("q", { options: seven, answerId: "o0" })],
  });
  assert.equal(many.ok, false);
  if (!many.ok) assert.ok(many.errors.some((error) => error.path === "data.tasks.0.options"));
});

test("catalog examples match their schemas", () => {
  const catalog = templateCatalog() as {
    i18n: { locales: string[]; defaultLocale: string };
    templates: { templateId: string; version: number; example: unknown }[];
  };
  assert.deepEqual(catalog.i18n.locales, ["en", "zh-CN", "ja"]);
  assert.equal(catalog.i18n.defaultLocale, "en");
  assert.deepEqual(
    catalog.templates.map((entry) => entry.templateId),
    ["choice", "read", "composite"],
  );
  for (const entry of catalog.templates) {
    const result = validateTemplateData(entry.templateId, entry.version, entry.example);
    assert.equal(result.ok, true, JSON.stringify(result));
  }
});

test("composite accepts localized maps and rejects unsupported locales", () => {
  const valid = validateTemplateData("composite", 1, {
    title: { en: "Ordering coffee", "zh-CN": "点咖啡", ja: "コーヒー注文" },
    presentation: {
      kind: "dialogue",
      summary: { en: "At a cafe.", "zh-CN": "在咖啡馆。", ja: "カフェで。" },
      notes: { en: "Polite request.", "zh-CN": "礼貌点单。", ja: "丁寧な注文。" },
      blocks: [
        {
          speaker: { en: "Customer", "zh-CN": "顾客", ja: "客" },
          text: "Coffee, please.",
          translation: { en: "Coffee, please.", "zh-CN": "请给我咖啡。", ja: "コーヒーをお願いします。" },
          terms: { en: ["please: polite request"], "zh-CN": ["please：礼貌请求"] },
        },
      ],
    },
    tasks: [
      {
        id: "where",
        kind: "single_choice",
        prompt: { en: "Where are they?", "zh-CN": "他们在哪里？" },
        options: [
          { id: "cafe", label: { en: "Cafe", "zh-CN": "咖啡馆" } },
          { id: "station", label: { en: "Station", "zh-CN": "车站" } },
        ],
        answerId: "cafe",
      },
    ],
  });
  assert.equal(valid.ok, true, JSON.stringify(valid));

  const invalid = validateTemplateData("composite", 1, {
    title: { en: "Ordering coffee", ko: "커피 주문" },
    presentation: { kind: "brief", summary: {} },
    tasks: [
      {
        id: "where",
        kind: "single_choice",
        prompt: { fr: "Où ?" },
        options: [
          { id: "cafe", label: { en: "" } },
          { id: "station", label: "Station" },
        ],
        answerId: "cafe",
      },
    ],
  });
  assert.equal(invalid.ok, false);
  if (invalid.ok) return;
  const paths = invalid.errors.map((error) => error.path);
  for (const path of [
    "data.title.ko",
    "data.presentation.summary",
    "data.tasks.0.prompt.fr",
    "data.tasks.0.options.0.label.en",
  ]) {
    assert.ok(paths.includes(path), path);
  }
});
