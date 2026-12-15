import assert from "node:assert/strict";
import test from "node:test";
import { parseToolCall, toolCatalog } from "../lib/mcp-contract";

const sha = "ab".repeat(32);

test("audio upload rejects a body over 25 MB", () => {
  const parsed = parseToolCall("create_audio_upload", {
    visibility: "private",
    sha256: sha,
    mimeType: "audio/mpeg",
    byteSize: 26 * 1024 * 1024,
    durationMs: 1000,
    format: "mp3",
  });
  assert.equal(parsed.ok, false);
  if (!parsed.ok) assert.equal(parsed.error.code, "PAYLOAD_TOO_LARGE");
});

test("upsert rejects removed read template and missing composite fields", () => {
  const removed = parseToolCall("upsert_card", {
    externalId: "news-1",
    visibility: "private",
    tags: ["daily-jp-news"],
    templateId: "read",
    templateVersion: 1,
    audioAssetId: "11111111-1111-1111-1111-111111111111",
    data: { title: "新闻", blocks: [{ text: "今日のニュースです。" }] },
    autoPublish: true,
  });
  assert.equal(removed.ok, false);
  if (!removed.ok) assert.equal(removed.error.code, "INVALID_TEMPLATE_DATA");

  const missing = parseToolCall("upsert_card", {
    externalId: "news-1",
    visibility: "private",
    tags: ["daily-jp-news"],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId: "11111111-1111-1111-1111-111111111111",
    data: { title: "新闻" },
    autoPublish: true,
  });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.error.code, "INVALID_TEMPLATE_DATA");
});

test("a valid task-free composite card keeps autoPublish on by default", () => {
  const parsed = parseToolCall("upsert_card", {
    externalId: "news-1",
    visibility: "private",
    tags: ["daily-jp-news"],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId: "11111111-1111-1111-1111-111111111111",
    data: {
      title: "新闻",
      presentation: { kind: "article", blocks: [{ text: "今日のニュースです。" }] },
    },
  });
  assert.equal(parsed.ok, true);
  if (parsed.ok && parsed.tool.name === "upsert_card") assert.equal(parsed.tool.autoPublish, true);
});

const audioAssetId = "11111111-1111-1111-1111-111111111111";

function compositeData(evidenceSentenceIndex?: number) {
  return {
    title: "Ordering coffee",
    presentation: {
      kind: "brief",
      summary: "At a cafe.",
    },
    tasks: [
      {
        id: "where",
        kind: "single_choice",
        prompt: "Where are they?",
        ...(evidenceSentenceIndex !== undefined ? { evidenceSentenceIndex } : {}),
        options: [
          { id: "cafe", label: "Cafe" },
          { id: "station", label: "Station" },
        ],
        answerId: "cafe",
      },
    ],
  };
}

test("upsert accepts composite@1", () => {
  const parsed = parseToolCall("upsert_card", {
    externalId: "mix-1",
    visibility: "private",
    tags: [],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId,
    data: compositeData(0),
    transcript: [{ speaker: "A", line: "Coffee, please." }],
  });
  assert.equal(parsed.ok, true);
  if (!parsed.ok || parsed.tool.name !== "upsert_card") return;
  assert.equal(parsed.tool.templateId, "composite");
  const tasks = parsed.tool.data.tasks as { revealMode: string }[];
  assert.equal(tasks[0].revealMode, "at_ratio");
});

test("composite evidenceSentenceIndex must point at a transcript line", () => {
  const parsed = parseToolCall("upsert_card", {
    externalId: "mix-1",
    visibility: "private",
    tags: [],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId,
    data: compositeData(1),
    transcript: [{ speaker: "A", line: "Coffee, please." }],
  });
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.equal(parsed.error.code, "INVALID_TEMPLATE_DATA");
  const details = parsed.error.details as { path: string }[];
  assert.ok(details.some((detail) => detail.path === "data.tasks.0.evidenceSentenceIndex"));
});

test("upsert accepts localized transcript speaker, translation, and terms", () => {
  const parsed = parseToolCall("upsert_card", {
    externalId: "mix-i18n",
    visibility: "private",
    tags: [],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId,
    data: {
      title: { en: "Ordering coffee", "zh-CN": "点咖啡", ja: "コーヒー注文" },
      presentation: { kind: "dialogue" },
      tasks: [
        {
          id: "where",
          kind: "single_choice",
          prompt: { en: "Where are they?", "zh-CN": "他们在哪里？", ja: "どこにいますか？" },
          options: [
            { id: "cafe", label: { en: "Cafe", "zh-CN": "咖啡馆", ja: "カフェ" } },
            { id: "station", label: { en: "Station", "zh-CN": "车站", ja: "駅" } },
          ],
          answerId: "cafe",
        },
      ],
    },
    transcript: [
      {
        speaker: { en: "Customer", "zh-CN": "顾客", ja: "客" },
        line: "Coffee, please.",
        translation: { en: "Coffee, please.", "zh-CN": "请给我咖啡。", ja: "コーヒーをお願いします。" },
        terms: { en: ["please: polite request"], "zh-CN": ["please：礼貌请求"] },
      },
    ],
  });
  assert.equal(parsed.ok, true);
  if (!parsed.ok || parsed.tool.name !== "upsert_card") return;
  assert.deepEqual(parsed.tool.transcript[0].speaker, { en: "Customer", "zh-CN": "顾客", ja: "客" });
  assert.deepEqual(parsed.tool.transcript[0].terms, { en: ["please: polite request"], "zh-CN": ["please：礼貌请求"] });
});

test("upsert rejects unsupported locales in transcript", () => {
  const parsed = parseToolCall("upsert_card", {
    externalId: "mix-bad-i18n",
    visibility: "private",
    tags: [],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId,
    data: compositeData(0),
    transcript: [
      {
        speaker: { es: "Cliente" },
        line: "Coffee, please.",
      },
    ],
  });
  assert.equal(parsed.ok, false);
  if (!parsed.ok) assert.equal(parsed.error.code, "INVALID_INPUT");
});

test("create_pool accepts localized label and description and rejects unknown locales or oversized text", () => {
  const ok = parseToolCall("create_pool", {
    visibility: "private",
    slug: "conv37-magazine",
    label: { en: "Weekly Magazine", "zh-CN": "便利店会话37·周刊杂志", ja: "コンビニ会話37・週刊誌" },
    description: { en: "N5 convenience store", "zh-CN": "N5 便利店会话" },
  });
  assert.equal(ok.ok, true);
  if (ok.ok && ok.tool.name === "create_pool") {
    assert.deepEqual(ok.tool.label, {
      en: "Weekly Magazine",
      "zh-CN": "便利店会话37·周刊杂志",
      ja: "コンビニ会話37・週刊誌",
    });
  }

  const badLocale = parseToolCall("create_pool", {
    visibility: "private",
    slug: "conv37-magazine",
    label: { fr: "Magazine" },
  });
  assert.equal(badLocale.ok, false);
  if (!badLocale.ok) assert.equal(badLocale.error.code, "INVALID_INPUT");

  const tooLong = parseToolCall("create_pool", {
    visibility: "private",
    slug: "conv37-magazine",
    label: { en: "x".repeat(81) },
  });
  assert.equal(tooLong.ok, false);
  if (!tooLong.ok) assert.equal(tooLong.error.code, "INVALID_INPUT");
});

test("update_pool requires label or description and allows clearing description with null", () => {
  const empty = parseToolCall("update_pool", { visibility: "private", slug: "daily-jp" });
  assert.equal(empty.ok, false);

  const rename = parseToolCall("update_pool", {
    visibility: "private",
    slug: "daily-jp",
    label: { en: "Daily Japanese", "zh-CN": "每日日语", ja: "毎日日本語" },
    description: null,
  });
  assert.equal(rename.ok, true);
  if (rename.ok && rename.tool.name === "update_pool") {
    assert.deepEqual(rename.tool.label, { en: "Daily Japanese", "zh-CN": "每日日语", ja: "毎日日本語" });
    assert.equal(rename.tool.description, null);
  }
});

test("delete_pool validates visibility and slug and toolCatalog exposes all 11 tools", () => {
  const del = parseToolCall("delete_pool", { visibility: "private", slug: "old-pool" });
  assert.equal(del.ok, true);
  if (del.ok && del.tool.name === "delete_pool") {
    assert.equal(del.tool.slug, "old-pool");
  }

  const bad = parseToolCall("delete_pool", { visibility: "private", slug: "Bad_Slug" });
  assert.equal(bad.ok, false);

  const names = (toolCatalog() as { name: string }[]).map((entry) => entry.name);
  assert.deepEqual(names, [
    "list_pools",
    "create_pool",
    "update_pool",
    "delete_pool",
    "create_audio_upload",
    "upsert_card",
    "get_card",
    "lookup_vocab",
    "get_vocab_occurrences",
    "publish_pool",
    "archive_card",
  ]);
});
