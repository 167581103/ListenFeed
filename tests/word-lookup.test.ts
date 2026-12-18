import assert from "node:assert/strict";
import test from "node:test";
import { toCardInstance } from "../lib/card-instance";
import { parseToolCall } from "../lib/mcp-contract";
import { snapshotItem } from "../lib/pool-snapshot";
import { toPublishableItem } from "../lib/published-item";
import {
  buildConjugations,
  deriveVocabKey,
  mergeVocabSenses,
  isTokenClickable,
  orderConjugations,
  orderSenses,
  resolveExternalDictionary,
  resolveFormChainLabel,
  resolveFormLabel,
  sentenceReadingForToken,
  resolvePosLabel,
  type GlossaryEntry,
  type GlossaryMap,
  type TextToken,
} from "../lib/word-lookup";

const audioAssetId = "11111111-1111-1111-1111-111111111111";

const SAMPLE_CARD_DATA = {
  title: { en: "Winter Scenery", "zh-CN": "冬日雪景", ja: "冬の景色" },
  presentation: { kind: "article", blocks: [] },
  tasks: [],
};

const SAMPLE_GLOSSARY: GlossaryMap = {
  fuyu: { lemma: "冬", reading: "ふゆ", pos: "noun", senses: [{ "zh-CN": "冬天", en: "winter", spellings: ["ふゆ", "冬"] }] },
  ni: {
    lemma: "に",
    reading: "に",
    pos: "particle",
    senses: [
      { "zh-CN": "表示变化的结果", en: "marks result of change", spellings: ["に"] },
      { "zh-CN": "表示附着位置", en: "marks location", spellings: ["に"] },
    ],
  },
  naru: {
    lemma: "なる",
    reading: "なる",
    pos: "v5r",
    senses: [
      { "zh-CN": "变成", en: "to become", spellings: ["なる"] },
      { "zh-CN": "到了（季节）", en: "to reach (a season)", spellings: ["なる"] },
    ],
  },
  to: { lemma: "と", reading: "と", pos: "particle", senses: [{ "zh-CN": "一……就……", en: "when", spellings: ["と"] }] },
  michi: { lemma: "道", reading: "みち", pos: "noun", senses: [{ "zh-CN": "道路", en: "road", spellings: ["みち", "道"] }] },
  ya: { lemma: "や", reading: "や", pos: "particle", senses: [{ "zh-CN": "……和……", en: "and", spellings: ["や"] }] },
  ki: { lemma: "木", reading: "き", pos: "noun", senses: [{ "zh-CN": "树", en: "tree", spellings: ["き", "木"] }] },
  eda: { lemma: "枝", reading: "えだ", pos: "noun", senses: [{ "zh-CN": "树枝", en: "branch", spellings: ["えだ", "枝"] }] },
  yuki: { lemma: "雪", reading: "ゆき", pos: "noun", senses: [{ "zh-CN": "雪", en: "snow", spellings: ["ゆき", "雪"] }] },
  tsumoru: { lemma: "積もる", reading: "つもる", pos: "v5r", senses: [{ "zh-CN": "堆积", en: "to pile up", spellings: ["つもる", "積もる"] }] },
  totemo: { lemma: "とても", reading: "とても", pos: "adverb", senses: [{ "zh-CN": "非常", en: "very", spellings: ["とても"] }] },
  fushigi: { lemma: "不思議", reading: "ふしぎ", pos: "adj-na", senses: [{ "zh-CN": "奇妙", en: "magical", spellings: ["ふしぎ", "不思議"] }] },
  kirei: { lemma: "綺麗", reading: "きれい", pos: "adj-na", senses: [{ "zh-CN": "美丽", en: "beautiful", spellings: ["きれい", "綺麗"] }] },
  keshiki: { lemma: "景色", reading: "けしき", pos: "noun", senses: [{ "zh-CN": "景色", en: "scenery", spellings: ["けしき", "景色"] }] },
};

const SAMPLE_LINE = "冬になると、道や木のえだに雪がつもって、とてもふしぎで、きれいなけしきになります。";
const SAMPLE_TOKENS: TextToken[] = [
  { text: "冬", ref: "fuyu", senseIndex: 0 },
  { text: "に", ref: "ni", senseIndex: 0 },
  { text: "なる", ref: "naru", formId: "dict", senseIndex: 1 },
  { text: "と", ref: "to", senseIndex: 0 },
  { text: "、" },
  { text: "道", ref: "michi", senseIndex: 0 },
  { text: "や", ref: "ya", senseIndex: 0 },
  { text: "木", ref: "ki", senseIndex: 0 },
  { text: "の", clickable: false },
  { text: "えだ", ref: "eda", senseIndex: 0 },
  { text: "に", ref: "ni", senseIndex: 1 },
  { text: "雪", ref: "yuki", senseIndex: 0 },
  { text: "が", clickable: false },
  { text: "つもって", ref: "tsumoru", formId: "te", senseIndex: 0 },
  { text: "、" },
  { text: "とても", ref: "totemo", senseIndex: 0 },
  { text: "ふしぎで", ref: "fushigi", formId: "na_de", senseIndex: 0 },
  { text: "、" },
  { text: "きれいな", ref: "kirei", formId: "na_rentai", senseIndex: 0 },
  { text: "けしき", ref: "keshiki", senseIndex: 0 },
  { text: "に", ref: "ni", senseIndex: 0 },
  { text: "なります", ref: "naru", formId: "masu", senseIndex: 0 },
  { text: "。" },
];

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
      ["passive", "積もられる"],
      ["causative", "積もらせる"],
      ["causative_passive", "積もらせられる"],
      ["imperative", "積もれ"],
      ["ba", "積もれば"],
      ["volitional", "積もろう"],
    ],
  );

  const ordered = orderConjugations(tags, "te");
  assert.equal(ordered[0].id, "te");
  assert.deepEqual(
    ordered.slice(1).map((t) => t.id),
    [
      "dict",
      "masu",
      "ta",
      "nai",
      "potential",
      "passive",
      "causative",
      "causative_passive",
      "imperative",
      "ba",
      "volitional",
    ],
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
    "ja:積もる:つもる:v5r",
  );
  assert.equal(
    deriveVocabKey("ja", {
      lemma: "はし",
      reading: "はし",
      pos: "noun",
      homonymId: 1,
      senses: [{ en: "chopsticks" }],
    }),
    "ja:はし:はし:noun#1",
  );
});

test("Japanese winter scenery card passes strict MCP upsert_card validation", () => {
  const parsed = parseToolCall("upsert_card", {
    externalId: "jp-winter-scenery",
    visibility: "private",
    tags: ["n5"],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId,
    data: SAMPLE_CARD_DATA,
    transcript: [
      {
        speaker: "Narrator",
        line: SAMPLE_LINE,
        translation: "When winter comes, snow piles up on roads and branches.",
        tokens: SAMPLE_TOKENS,
        startMs: 0,
        endMs: 9000,
      },
    ],
    glossary: SAMPLE_GLOSSARY,
    features: { language: "ja", locale: "ja-JP", level: "A1" },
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
    glossary: { yuki: { lemma: "雪", pos: "noun", senses: [{ en: "snow", spellings: ["雪"] }] } },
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
    glossary: { yuki: { lemma: "雪", pos: "noun", senses: [{ en: "snow", spellings: ["雪"] }] } },
    transcript: [{ speaker: "A", line: "雪", tokens: [{ text: "雪", ref: "yuki", formId: "te", senseIndex: 0 }] }],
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
    card_data: SAMPLE_CARD_DATA,
    glossary: SAMPLE_GLOSSARY,
    options: [],
    answer_id: "",
    transcript: [
      {
        speaker: "Narrator",
        line: SAMPLE_LINE,
        translation: "Winter snow.",
        terms: [],
        tokens: SAMPLE_TOKENS,
        startMs: 0,
        endMs: 5000,
      },
    ],
    tag_slugs: ["n5"],
  });

  const snap = snapshotItem(publishable);
  assert.ok(snap.glossary?.tsumoru);
  assert.equal(snap.transcript[0].tokens?.length, SAMPLE_TOKENS.length);

  const card = toCardInstance(snap);
  assert.equal(card.language, "ja");
  assert.ok(card.glossary?.naru);
  assert.equal(card.transcript[0].tokens?.[13].formId, "te");
});

test("buildConjugations handles passive/causative/imperative and Japanese irregulars accurately", () => {
  // v5u standard: 言う
  const iu = buildConjugations({ lemma: "言う", reading: "いう", pos: "v5u", senses: [{ en: "to say" }] });
  assert.equal(iu.find((t) => t.id === "passive")?.surface, "言われる");
  assert.equal(iu.find((t) => t.id === "causative")?.surface, "言わせる");
  assert.equal(iu.find((t) => t.id === "causative_passive")?.surface, "言わせられる");
  assert.equal(iu.find((t) => t.id === "imperative")?.surface, "言え");

  // Special polite v5r: いらっしゃる / くださる / ござる
  const irassharu = buildConjugations({ lemma: "いらっしゃる", pos: "v5r", senses: [{ en: "to go/come (honorific)" }] });
  assert.equal(irassharu.find((t) => t.id === "masu")?.surface, "いらっしゃいます");
  assert.equal(irassharu.find((t) => t.id === "imperative")?.surface, "いらっしゃい");
  assert.equal(irassharu.find((t) => t.id === "potential"), undefined);

  const gozaru = buildConjugations({ lemma: "ござる", pos: "v5r", senses: [{ en: "to be (polite)" }] });
  assert.equal(gozaru.find((t) => t.id === "masu")?.surface, "ございます");
  assert.equal(gozaru.find((t) => t.id === "imperative"), undefined);

  // U-onbin v5u: 問う
  const tou = buildConjugations({ lemma: "問う", reading: "とう", pos: "v5u", senses: [{ en: "to ask" }] });
  assert.equal(tou.find((t) => t.id === "te")?.surface, "問うて");
  assert.equal(tou.find((t) => t.id === "ta")?.surface, "問うた");

  // Defective / inherently stative verbs omit non-existent forms
  const aru = buildConjugations({ lemma: "ある", pos: "v5r", senses: [{ en: "to exist" }] });
  assert.equal(aru.find((t) => t.id === "nai")?.surface, "ない");
  assert.equal(aru.find((t) => t.id === "potential"), undefined);
  assert.equal(aru.find((t) => t.id === "passive"), undefined);
  assert.equal(aru.find((t) => t.id === "imperative"), undefined);

  const dekiru = buildConjugations({ lemma: "できる", pos: "v1", senses: [{ en: "can do" }] });
  assert.equal(dekiru.find((t) => t.id === "potential"), undefined);
  assert.equal(dekiru.find((t) => t.id === "passive"), undefined);

  const wakaru = buildConjugations({ lemma: "わかる", pos: "v5r", senses: [{ en: "to understand" }] });
  assert.equal(wakaru.find((t) => t.id === "potential"), undefined);

  // vs stem without trailing する
  const benkyou = buildConjugations({ lemma: "勉強", reading: "べんきょう", pos: "vs", senses: [{ en: "to study" }] });
  assert.equal(benkyou.find((t) => t.id === "dict")?.surface, "勉強する");
  assert.equal(benkyou.find((t) => t.id === "passive")?.surface, "勉強される");

  // Compound 〜いい vs regular 〜い (かわいい must NOT turn into かわよく!)
  const kakkoii = buildConjugations({ lemma: "かっこいい", pos: "adj-i", senses: [{ en: "cool" }] });
  assert.equal(kakkoii.find((t) => t.id === "ku")?.surface, "かっこよく");
  assert.equal(kakkoii.find((t) => t.id === "katta")?.surface, "かっこよかった");

  const tsugou = buildConjugations({ lemma: "都合がいい", pos: "adj-i", senses: [{ en: "convenient" }] });
  assert.equal(tsugou.find((t) => t.id === "ku")?.surface, "都合がよく");

  const kawaii = buildConjugations({ lemma: "かわいい", pos: "adj-i", senses: [{ en: "cute" }] });
  assert.equal(kawaii.find((t) => t.id === "ku")?.surface, "かわいく");
  assert.equal(kawaii.find((t) => t.id === "katta")?.surface, "かわいかった");
});

test("formChain validates cleanly in upsert_card and formats localized chain labels", () => {
  assert.equal(resolveFormChainLabel(["passive", "te"], "v5u", "zh-CN"), "被动 · て形");
  assert.equal(resolveFormChainLabel(["passive", "te"], "v5u", "ja"), "受身・て形");
  assert.equal(resolveFormChainLabel(["passive", "te"], "v5u", "en"), "passive · te");
  assert.equal(resolveFormChainLabel(["potential", "nai", "ta"], "v1", "zh-CN"), "可能 · ない · た形");

  const ok = parseToolCall("upsert_card", {
    externalId: "jp-formchain-1",
    visibility: "private",
    tags: [],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId,
    features: { language: "ja" },
    data: SAMPLE_CARD_DATA,
    glossary: {
      iu: { lemma: "言う", reading: "いう", pos: "v5u", senses: [{ en: "to say", "zh-CN": "说", spellings: ["いう", "言う"] }] },
      teiru: { lemma: "ている", reading: "ている", pos: "expression", senses: [{ en: "progressive/resultative state", "zh-CN": "表示进行或状态持续", spellings: ["ている"] }] },
    },
    transcript: [
      {
        speaker: "Narrator",
        line: "戸隠山になったと言われています。",
        tokens: [
          { text: "戸隠山になったと" },
          { text: "言われて", ref: "iu", formChain: ["passive", "te"], senseIndex: 0 },
          { text: "います", ref: "teiru", senseIndex: 0 },
          { text: "。" },
        ],
      },
    ],
  });
  assert.equal(ok.ok, true);
  if (ok.ok && ok.tool.name === "upsert_card") {
    assert.deepEqual(ok.tool.transcript[0].tokens?.[1].formChain, ["passive", "te"]);
  }

  // Rejects formChain incompatible with pos (e.g. adj-i form on a verb)
  const badStep = parseToolCall("upsert_card", {
    externalId: "jp-formchain-bad",
    visibility: "private",
    tags: [],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId,
    data: SAMPLE_CARD_DATA,
    glossary: {
      iu: { lemma: "言う", reading: "いう", pos: "v5u", senses: [{ en: "to say" }] },
    },
    transcript: [
      {
        speaker: "Narrator",
        line: "言われて",
        tokens: [{ text: "言われて", ref: "iu", formChain: ["passive", "katta"] }],
      },
    ],
  });
  assert.equal(badStep.ok, false);
  if (!badStep.ok) assert.equal(badStep.error.code, "INVALID_TEMPLATE_DATA");

  // Rejects empty formChain
  const emptyChain = parseToolCall("upsert_card", {
    externalId: "jp-formchain-empty",
    visibility: "private",
    tags: [],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId,
    data: SAMPLE_CARD_DATA,
    glossary: {
      iu: { lemma: "言う", reading: "いう", pos: "v5u", senses: [{ en: "to say" }] },
    },
    transcript: [
      {
        speaker: "Narrator",
        line: "言われて",
        tokens: [{ text: "言われて", ref: "iu", formChain: [] }],
      },
    ],
  });
  assert.equal(emptyChain.ok, false);
});

test("token reading accepts kana for this sentence and rejects other scripts", () => {
  const ok = parseToolCall("upsert_card", {
    externalId: "jp-reading-1",
    visibility: "private",
    tags: [],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId,
    features: { language: "ja" },
    data: SAMPLE_CARD_DATA,
    glossary: {
      tanaka: { lemma: "田中", reading: "たなか", pos: "noun", senses: [{ en: "Tanaka", spellings: ["たなか", "田中"] }] },
    },
    transcript: [
      {
        speaker: "Narrator",
        line: "田中です。",
        tokens: [
          { text: "田中", ref: "tanaka", reading: "たなか", senseIndex: 0 },
          { text: "です" },
          { text: "。" },
        ],
      },
    ],
  });
  assert.equal(ok.ok, true);
  if (ok.ok && ok.tool.name === "upsert_card") {
    assert.equal(ok.tool.transcript[0].tokens?.[0].reading, "たなか");
  }

  const kanjiReading = parseToolCall("upsert_card", {
    externalId: "jp-reading-kanji",
    visibility: "private",
    tags: [],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId,
    data: SAMPLE_CARD_DATA,
    transcript: [
      {
        speaker: "Narrator",
        line: "田中",
        tokens: [{ text: "田中", reading: "田中" }],
      },
    ],
  });
  assert.equal(kanjiReading.ok, false);
  if (!kanjiReading.ok) assert.match(kanjiReading.error.message, /hiragana or katakana/);
});

test("sentenceReadingForToken uses the glossary reading of this form", () => {
  assert.equal(
    sentenceReadingForToken({ text: "戸隠" }, { lemma: "戸隠", reading: "とがくし", pos: "noun" }),
    "とがくし",
  );
  assert.equal(
    sentenceReadingForToken(
      { text: "育った", formId: "ta" },
      { lemma: "育つ", reading: "そだつ", pos: "v5t" },
    ),
    "そだった",
  );
  assert.equal(
    sentenceReadingForToken(
      { text: "言われて", formChain: ["passive", "te"] },
      { lemma: "言う", reading: "いう", pos: "v5u" },
    ),
    "いわれて",
  );
  assert.equal(
    sentenceReadingForToken({ text: "寒く", formId: "ku" }, { lemma: "寒い", reading: "さむい", pos: "adj-i" }),
    "さむく",
  );
  assert.equal(
    sentenceReadingForToken({ text: "します", formId: "masu" }, { lemma: "する", reading: "する", pos: "vs" }),
    undefined,
  );
  assert.equal(
    sentenceReadingForToken({ text: "いえ", formId: "dict" }, { lemma: "言う", reading: "いう", pos: "v5u" }),
    undefined,
  );
  assert.equal(
    sentenceReadingForToken({ text: "所" }, { lemma: "ところ", reading: "ところ", pos: "noun" }),
    undefined,
  );
});

test("upsert_card requires spellings and returns the sense list", () => {
  const parsed = parseToolCall("upsert_card", {
    externalId: "spellings-required",
    visibility: "private",
    tags: [],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId,
    data: SAMPLE_CARD_DATA,
    glossary: {
      katai: {
        lemma: "堅い",
        reading: "かたい",
        pos: "adj-i",
        senses: [
          { "zh-CN": "坚硬", en: "hard" },
          { "zh-CN": "坚决", en: "firm", spellings: ["堅い"] },
        ],
      },
    },
    transcript: [],
  });
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  const details = parsed.error.details as {
    path: string;
    vocab?: { lemma: string; reading?: string; senses: { index: number; spellings: string[] | null }[] };
  }[];
  const issue = details.find((item) => item.path === "glossary.katai.senses.0.spellings");
  assert.ok(issue);
  assert.match(issue?.message ?? "", /kana reading/);
  assert.equal(issue?.vocab?.lemma, "堅い");
  assert.equal(issue?.vocab?.reading, "かたい");
  assert.equal(issue?.vocab?.senses[0]?.spellings, null);
  assert.deepEqual(issue?.vocab?.senses[1]?.spellings, ["堅い"]);
});

test("upsert_card requires senseIndex on a linked token and returns that entry", () => {
  const parsed = parseToolCall("upsert_card", {
    externalId: "sense-required",
    visibility: "private",
    tags: [],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId,
    data: SAMPLE_CARD_DATA,
    glossary: {
      katai: {
        lemma: "堅い",
        reading: "かたい",
        pos: "adj-i",
        senses: [
          { "zh-CN": "坚硬", en: "hard", spellings: ["かたい", "硬い", "固い"] },
          { "zh-CN": "坚决", en: "firm", spellings: ["かたい", "堅い"] },
        ],
      },
    },
    transcript: [{ speaker: "A", line: "硬い", tokens: [{ text: "硬い", ref: "katai" }] }],
  });
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  const details = parsed.error.details as {
    path: string;
    message: string;
    vocab?: { ref?: string; senses: { index: number; spellings: string[] | null }[] };
  }[];
  const issue = details.find((item) => item.path === "transcript.0.tokens.0.senseIndex");
  assert.equal(issue?.message, "senseIndex is required when ref is set");
  assert.equal(issue?.vocab?.ref, "katai");
  assert.deepEqual(issue?.vocab?.senses[0]?.spellings, ["かたい", "硬い", "固い"]);
  assert.deepEqual(issue?.vocab?.senses[1]?.spellings, ["かたい", "堅い"]);
});

test("upsert_card requires the kana reading in spellings and accepts kanji written beside it", () => {
  const empty = parseToolCall("upsert_card", {
    externalId: "spellings-empty",
    visibility: "private",
    tags: [],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId,
    data: SAMPLE_CARD_DATA,
    glossary: {
      soba: {
        lemma: "そば",
        reading: "そば",
        pos: "noun",
        senses: [{ "zh-CN": "荞麦面", en: "soba", spellings: [] }],
      },
    },
    transcript: [],
  });
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.match(empty.error.message, /kana reading/);

  const kanjiOnly = parseToolCall("upsert_card", {
    externalId: "spellings-kanji",
    visibility: "private",
    tags: [],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId,
    data: SAMPLE_CARD_DATA,
    glossary: {
      soba: {
        lemma: "そば",
        reading: "そば",
        pos: "noun",
        senses: [{ "zh-CN": "荞麦面", en: "soba", spellings: ["蕎麦"] }],
      },
    },
    transcript: [],
  });
  assert.equal(kanjiOnly.ok, false);
  if (!kanjiOnly.ok) assert.match(kanjiOnly.error.message, /kana reading/);

  const written = parseToolCall("upsert_card", {
    externalId: "spellings-written",
    visibility: "private",
    tags: [],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId,
    data: SAMPLE_CARD_DATA,
    glossary: {
      soba: {
        lemma: "そば",
        reading: "そば",
        pos: "noun",
        senses: [{ "zh-CN": "荞麦面", en: "soba", spellings: ["そば", "蕎麦"] }],
      },
      desu: {
        lemma: "です",
        reading: "です",
        pos: "expression",
        senses: [{ "zh-CN": "是", en: "copula", spellings: ["です"] }],
      },
    },
    transcript: [],
  });
  assert.equal(written.ok, true);
});

test("mergeVocabSenses fills missing spellings and unions spellings already stored", () => {
  const filled = mergeVocabSenses([{ en: "hard" }], [{ en: "hard", spellings: ["かたい", "硬い", "固い"] }]);
  assert.equal(filled.changed, true);
  assert.deepEqual(filled.senses[0], { en: "hard", spellings: ["かたい", "硬い", "固い"] });

  const kept = mergeVocabSenses(
    [{ en: "hard", spellings: ["かたい", "硬い", "固い"] }],
    [{ en: "hard", spellings: ["かたい", "堅い"] }],
  );
  assert.equal(kept.changed, true);
  assert.deepEqual(kept.senses[0], { en: "hard", spellings: ["かたい", "硬い", "固い", "堅い"] });

  const mountain = mergeVocabSenses(
    [{ "zh-CN": "山间", spellings: ["やまあい", "山あい"] }],
    [{ "zh-CN": "山间", spellings: ["やまあい", "山あい", "山間"] }],
  );
  assert.equal(mountain.changed, true);
  assert.deepEqual(mountain.senses[0], { "zh-CN": "山间", spellings: ["やまあい", "山あい", "山間"] });

  const unchanged = mergeVocabSenses(
    [{ "zh-CN": "山间", spellings: ["やまあい", "山あい", "山間"] }],
    [{ "zh-CN": "山间", spellings: ["山間"] }],
  );
  assert.equal(unchanged.changed, false);
  assert.deepEqual(unchanged.senses[0], { "zh-CN": "山间", spellings: ["やまあい", "山あい", "山間"] });

  const replacedKanjiOnly = mergeVocabSenses(
    [{ en: "soba", spellings: ["蕎麦"] }],
    [{ en: "soba", spellings: ["そば", "蕎麦"] }],
  );
  assert.equal(replacedKanjiOnly.changed, true);
  assert.deepEqual(replacedKanjiOnly.senses[0], { en: "soba", spellings: ["そば", "蕎麦"] });
});
