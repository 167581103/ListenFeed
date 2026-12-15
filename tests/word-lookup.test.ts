import assert from "node:assert/strict";
import test from "node:test";
import { toCardInstance } from "../lib/card-instance";
import { parseToolCall } from "../lib/mcp-contract";
import { snapshotItem } from "../lib/pool-snapshot";
import { toPublishableItem } from "../lib/published-item";
import {
  buildConjugations,
  deriveVocabKey,
  isTokenClickable,
  orderConjugations,
  orderSenses,
  resolveExternalDictionary,
  resolveFormLabel,
  resolvePosLabel,
  type GlossaryEntry,
} from "../lib/word-lookup";
import { WORD_LOOKUP_PREVIEW_ITEM } from "../lib/word-lookup-preview-data";

const audioAssetId = "11111111-1111-1111-1111-111111111111";

test("buildConjugations generates deterministic fixed-order Japanese conjugations", () => {
  const tsumoru: GlossaryEntry = {
    lemma: "積もる",
    reading: "つもる",
    pos: "v5r",
    senses: [{ "zh-CN": "堆积", en: "to pile up" }],
  };
  const tags = buildConjugations(tsumoru);
  assert.deepEqual(
    tags.map((t) => [t.id, t.surface]),
    [
      ["dict", "積もる"],
      ["masu", "積もります"],
      ["te", "積もって"],
      ["ta", "積もった"],
      ["nai", "積もらない"],
      ["potential", "積もれる"],
      ["ba", "積もれば"],
      ["volitional", "積もろう"],
    ],
  );

  const ordered = orderConjugations(tags, "te");
  assert.equal(ordered[0].id, "te");
  assert.deepEqual(
    ordered.slice(1).map((t) => t.id),
    ["dict", "masu", "ta", "nai", "potential", "ba", "volitional"],
  );

  const iku = buildConjugations({ lemma: "行く", pos: "v5k-s", senses: [{ en: "to go" }] });
  assert.equal(iku.find((t) => t.id === "te")?.surface, "行って");
  assert.equal(iku.find((t) => t.id === "ta")?.surface, "行った");

  const aru = buildConjugations({ lemma: "ある", pos: "v5r", senses: [{ en: "to exist" }] });
  assert.equal(aru.find((t) => t.id === "nai")?.surface, "ない");

  const ii = buildConjugations({ lemma: "いい", pos: "adj-i", senses: [{ en: "good" }] });
  assert.equal(ii.find((t) => t.id === "kunai")?.surface, "よくない");
  assert.equal(ii.find((t) => t.id === "katta")?.surface, "よかった");

  const fushigi = buildConjugations({ lemma: "不思議", pos: "adj-na", senses: [{ en: "mysterious" }] });
  assert.deepEqual(
    fushigi.map((t) => [t.id, t.surface]),
    [
      ["dict", "不思議"],
      ["na_rentai", "不思議な"],
      ["na_de", "不思議で"],
      ["na_ni", "不思議に"],
      ["na_da", "不思議だ"],
      ["na_datta", "不思議だった"],
      ["na_janai", "不思議じゃない"],
    ],
  );

  const noun = buildConjugations({ lemma: "雪", pos: "noun", senses: [{ en: "snow" }] });
  assert.deepEqual(noun, []);
});

test("buildConjugations respects custom forms overrides for non-Japanese or irregular verbs", () => {
  const go: GlossaryEntry = {
    lemma: "go",
    pos: "verb",
    senses: [{ en: "to move toward" }],
    forms: [
      { id: "past", surface: "went" },
      { id: "base", surface: "go" },
      { id: "present_participle", surface: "going" },
    ],
  };
  const tags = buildConjugations(go);
  assert.deepEqual(
    tags.map((t) => [t.id, t.surface]),
    [
      ["base", "go"],
      ["past", "went"],
      ["present_participle", "going"],
    ],
  );
  assert.equal(orderConjugations(tags, "past")[0].surface, "went");
});

test("orderSenses promotes the active senseIndex to position 0 while preserving remaining order", () => {
  const senses = [{ en: "result of change" }, { en: "location" }, { en: "time point" }];
  const ranked = orderSenses(senses, 1);
  assert.deepEqual(
    ranked.map((r) => [r.originalIndex, r.isActive]),
    [
      [1, true],
      [0, false],
      [2, false],
    ],
  );
});

test("resolveExternalDictionary maps language and translationLocale using lemma", () => {
  assert.equal(
    resolveExternalDictionary("積もる", "ja", "zh-CN").url,
    "https://www.mojidict.com/searchText/%E7%A9%8D%E3%82%82%E3%82%8B",
  );
  assert.equal(
    resolveExternalDictionary("積もる", "ja", "en").url,
    "https://jisho.org/search/%E7%A9%8D%E3%82%82%E3%82%8B",
  );
  assert.equal(
    resolveExternalDictionary("積もる", "ja", "ja").url,
    "https://www.weblio.jp/content/%E7%A9%8D%E3%82%82%E3%82%8B",
  );
  assert.equal(resolvePosLabel("adj-na", "zh-CN"), "な形容词");
  assert.equal(resolveFormLabel("dict", "adj-na", "ja"), "語幹");
  assert.equal(
    deriveVocabKey("ja", { lemma: "積もる", reading: "つもる", pos: "v5r", senses: [{ en: "pile up" }] }),
    "ja:積もる:つもる",
  );
});

test("preview Japanese winter scenery card passes strict MCP upsert_card validation", () => {
  const parsed = parseToolCall("upsert_card", {
    externalId: WORD_LOOKUP_PREVIEW_ITEM.id,
    visibility: "private",
    tags: ["n5"],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId,
    data: WORD_LOOKUP_PREVIEW_ITEM.data,
    transcript: WORD_LOOKUP_PREVIEW_ITEM.transcript,
    glossary: WORD_LOOKUP_PREVIEW_ITEM.glossary,
    features: WORD_LOOKUP_PREVIEW_ITEM.features,
  });
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
  if (!parsed.ok || parsed.tool.name !== "upsert_card") return;
  assert.ok(parsed.tool.glossary?.tsumoru);
  assert.equal(
    isTokenClickable(parsed.tool.transcript[0].tokens![8], parsed.tool.glossary),
    false,
  );
  assert.equal(
    isTokenClickable(parsed.tool.transcript[0].tokens![13], parsed.tool.glossary),
    true,
  );
});

test("upsert_card rejects token mismatch, dangling refs, out-of-range senseIndex, and incompatible formId", () => {
  const baseData = {
    title: { en: "Winter", "zh-CN": "冬" },
    presentation: { kind: "article" },
    tasks: [],
  };

  const mismatch = parseToolCall("upsert_card", {
    externalId: "bad-concat",
    visibility: "private",
    tags: [],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId,
    data: baseData,
    glossary: { yuki: { lemma: "雪", pos: "noun", senses: [{ en: "snow" }] } },
    transcript: [{ speaker: "A", line: "雪です。", tokens: [{ text: "雪", ref: "yuki" }, { text: "です" }] }],
  });
  assert.equal(mismatch.ok, false);
  if (!mismatch.ok) assert.equal(mismatch.error.code, "INVALID_TEMPLATE_DATA");

  const dangling = parseToolCall("upsert_card", {
    externalId: "bad-ref",
    visibility: "private",
    tags: [],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId,
    data: baseData,
    glossary: {},
    transcript: [{ speaker: "A", line: "雪", tokens: [{ text: "雪", ref: "missing" }] }],
  });
  assert.equal(dangling.ok, false);
  if (!dangling.ok) assert.equal(dangling.error.code, "INVALID_TEMPLATE_DATA");

  const badSense = parseToolCall("upsert_card", {
    externalId: "bad-sense",
    visibility: "private",
    tags: [],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId,
    data: baseData,
    glossary: { yuki: { lemma: "雪", pos: "noun", senses: [{ en: "snow" }] } },
    transcript: [{ speaker: "A", line: "雪", tokens: [{ text: "雪", ref: "yuki", senseIndex: 1 }] }],
  });
  assert.equal(badSense.ok, false);
  if (!badSense.ok) assert.equal(badSense.error.code, "INVALID_TEMPLATE_DATA");

  const badForm = parseToolCall("upsert_card", {
    externalId: "bad-form",
    visibility: "private",
    tags: [],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId,
    data: baseData,
    glossary: { yuki: { lemma: "雪", pos: "noun", senses: [{ en: "snow" }] } },
    transcript: [{ speaker: "A", line: "雪", tokens: [{ text: "雪", ref: "yuki", formId: "te" }] }],
  });
  assert.equal(badForm.ok, false);
  if (!badForm.ok) assert.equal(badForm.error.code, "INVALID_TEMPLATE_DATA");
});

test("get_card parses valid arguments and rejects invalid visibility or externalId", () => {
  const ok = parseToolCall("get_card", { externalId: "jp-news-1", visibility: "private" });
  assert.equal(ok.ok, true);
  if (ok.ok && ok.tool.name === "get_card") {
    assert.equal(ok.tool.externalId, "jp-news-1");
    assert.equal(ok.tool.visibility, "private");
  }

  const badVis = parseToolCall("get_card", { externalId: "jp-news-1", visibility: "shared" });
  assert.equal(badVis.ok, false);
  const badId = parseToolCall("get_card", { externalId: "bad id", visibility: "private" });
  assert.equal(badId.ok, false);
});

test("published item, snapshot, and card instance preserve glossary and transcript tokens", () => {
  const publishable = toPublishableItem({
    id: "jp-winter-1",
    seq: 10,
    version: 1,
    question: "Winter",
    explanation: "",
    content_hash: "abc",
    duration_ms: 5000,
    webm_byte_size: null,
    learning_mode: "sentence-listening",
    language: "ja",
    visibility: "private",
    template_id: "composite",
    template_version: 1,
    card_data: WORD_LOOKUP_PREVIEW_ITEM.data,
    glossary: WORD_LOOKUP_PREVIEW_ITEM.glossary,
    options: [],
    answer_id: "",
    transcript: [
      {
        speaker: "Narrator",
        line: WORD_LOOKUP_PREVIEW_ITEM.transcript[0].line,
        translation: "Winter snow.",
        terms: [],
        tokens: WORD_LOOKUP_PREVIEW_ITEM.transcript[0].tokens,
        startMs: 0,
        endMs: 5000,
      },
    ],
    tag_slugs: ["n5"],
  });

  const snap = snapshotItem(publishable);
  assert.ok(snap.glossary?.tsumoru);
  assert.equal(snap.transcript[0].tokens?.length, WORD_LOOKUP_PREVIEW_ITEM.transcript[0].tokens?.length);

  const card = toCardInstance(snap);
  assert.equal(card.language, "ja");
  assert.ok(card.glossary?.naru);
  assert.equal(card.transcript[0].tokens?.[13].formId, "te");
});
