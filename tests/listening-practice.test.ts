import assert from "node:assert/strict";
import test from "node:test";
import type { ListeningSegment } from "../lib/listening-segments";
import {
  buildDictationBlocks,
  buildKeywordClozeExercise,
  buildWordTileExercise,
  checkDictation,
  checkDictationBlocks,
  isDictationBlockMatch,
  pickChallengeSentenceIndex,
  type TileExercise,
} from "../lib/listening-practice";
import type { GlossaryMap } from "../lib/word-lookup";

const PUNCT = /[\p{P}\p{S}]/u;

function assertPunctuationFree(exercise: TileExercise): string {
  for (const tile of exercise.tiles) assert.equal(PUNCT.test(tile.text), false, tile.text);
  for (const piece of exercise.answer) assert.equal(PUNCT.test(piece), false, piece);
  assert.deepEqual(
    exercise.layout.flatMap((part) => (part.kind === "tile" ? [part.slotIndex] : [])),
    exercise.answer.map((_, index) => index),
  );
  return exercise.layout.flatMap((part) => (part.kind === "punct" ? [part.text] : [])).join("");
}

function segment(partial: Partial<ListeningSegment> & Pick<ListeningSegment, "line">): ListeningSegment {
  return {
    speaker: "A",
    startMs: 0,
    endMs: 4000,
    ...partial,
  };
}

test("word tiles keep English and Japanese sentences reconstructable and within an ergonomic count", () => {
  const english = buildWordTileExercise(
    {
      line: "I went to the store yesterday.",
      tokens: [
        { text: "I" },
        { text: " " },
        { text: "went" },
        { text: " " },
        { text: "to" },
        { text: " " },
        { text: "the" },
        { text: " " },
        { text: "store" },
        { text: " " },
        { text: "yesterday" },
        { text: "." },
      ],
    },
    "en",
    "english-seed",
  );
  assert.equal(english.punctuationSuffix, ".");
  assert.deepEqual(english.answer, ["I", "went to the", "store", "yesterday"]);
  assert.equal(assertPunctuationFree(english), ".");
  assert.ok(english.answer.length >= 3 && english.answer.length <= 9);
  assert.notDeepEqual(english.tiles.map((tile) => tile.text), english.answer);
  assert.deepEqual(
    buildWordTileExercise(
      { line: "I went to the store yesterday.", tokens: [{ text: "I" }, { text: " went" }, { text: " yesterday." }] },
      "en",
      "english-seed",
    ).tiles.map((tile) => tile.id),
    buildWordTileExercise(
      { line: "I went to the store yesterday.", tokens: [{ text: "I" }, { text: " went" }, { text: " yesterday." }] },
      "en",
      "english-seed",
    ).tiles.map((tile) => tile.id),
  );

  const japanese = buildWordTileExercise(
    {
      line: "今日はいい天気ですね。",
      tokens: [
        { text: "今日" },
        { text: "は" },
        { text: "いい" },
        { text: "天気" },
        { text: "です" },
        { text: "ね" },
        { text: "。" },
      ],
    },
    "ja",
    "ja-seed",
  );
  assert.equal(japanese.punctuationSuffix, "。");
  assert.equal(japanese.answer.join("") + japanese.punctuationSuffix, "今日はいい天気ですね。");
  assert.equal(assertPunctuationFree(japanese), "。");
  assert.deepEqual(japanese.answer, ["今日は", "いい", "天気ですね"]);
  assert.notDeepEqual(japanese.tiles.map((tile) => tile.text), japanese.answer);

  const spoken = buildWordTileExercise(segment({ line: "I went to the store yesterday morning." }), "en");
  assert.equal(spoken.punctuationSuffix, ".");
  assert.deepEqual(spoken.answer, ["I", "went to the", "store", "yesterday", "morning"]);
  assert.equal(assertPunctuationFree(spoken), ".");
  assert.ok(spoken.tiles.length >= 3 && spoken.tiles.length <= 9);

  const thanks = buildWordTileExercise(segment({ line: "Thanks!" }), "en");
  assert.deepEqual(thanks.answer, ["Thanks"]);
  assert.equal(thanks.punctuationSuffix, "!");

  const yes = buildWordTileExercise(segment({ line: "はい" }), "ja");
  assert.deepEqual(yes.answer, ["はい"]);
  assert.equal(yes.tiles.length, 1);

  const chars = [..."あいうえおかきくけこさしすせそたちつてと"];
  const many = buildWordTileExercise(
    {
      line: chars.join(""),
      tokens: chars.map((text) => ({ text })),
    },
    "ja",
  );
  assert.ok(many.answer.length >= 3 && many.answer.length <= 9);
  assert.equal(many.answer.join(""), chars.join(""));
  assert.equal(many.answer.every((tile) => [...tile].length === 1), false);
  assert.equal(assertPunctuationFree(many), "");
});

test("word tile punctuation sits outside the tiles", () => {
  const bag = buildWordTileExercise(segment({ line: "はい、お願いします。……袋はご利用ですか？" }), "ja");
  assert.deepEqual(bag.answer, ["はい", "お願いします", "袋は", "ご利用ですか"]);
  assert.equal(bag.punctuationSuffix, "？");
  assert.equal(assertPunctuationFree(bag), "、。……？");

  const shrine = buildWordTileExercise(segment({ line: "中でも、「奥社」へつづく、やく2キロの道がゆうめいです。" }), "ja");
  assert.deepEqual(shrine.answer, ["中でも", "奥", "社", "へつづく", "やく2", "キロの", "道が", "ゆう", "めいです"]);
  assert.equal(shrine.punctuationSuffix, "。");
  assert.deepEqual(
    shrine.layout.flatMap((part) => (part.kind === "punct" ? [part.text] : [])),
    ["、「", "」", "、", "。"],
  );
  assert.equal(assertPunctuationFree(shrine), "、「」、。");
  assert.equal(shrine.answer.some((piece) => piece.includes("奥社")), false);

  const coffee = buildWordTileExercise(segment({ line: "Coffee, please! Wait—really?" }), "en");
  assert.deepEqual(coffee.answer, ["Coffee", "please", "Wait", "really"]);
  assert.equal(coffee.punctuationSuffix, "?");
  assert.deepEqual(
    coffee.layout.flatMap((part) => (part.kind === "punct" ? [part.text] : [])),
    [",", "!", "—", "?"],
  );
  assert.equal(assertPunctuationFree(coffee), ",!—?");

  const hyphen = buildWordTileExercise(segment({ line: "I don't want a check-in." }), "en");
  assert.deepEqual(hyphen.answer, ["I", "don't", "want a", "check-in"]);
  assert.equal(hyphen.punctuationSuffix, ".");
  assert.equal(hyphen.answer.some((piece) => PUNCT.test(piece.replace(/(?<=\p{L})['’-](?=\p{L})/gu, ""))), false);
});

test("keyword cloze prefers curated blanks, then terms, glossary senses, and an automatic content word", () => {
  const line = segment({
    line: "Coffee, please.",
    challenge: {
      target: "please",
      tip: { en: "polite request", "zh-CN": "礼貌请求" },
      choices: ["please", "thanks", "hello"],
    },
  });
  const curated = buildKeywordClozeExercise({
    segment: line,
    allSegments: [line],
    locale: "zh-CN",
    translationLocale: "zh-CN",
    language: "en",
    seed: "curated",
  });
  assert.ok(curated);
  assert.equal(curated.source, "curated");
  assert.equal(curated.target, "please");
  assert.equal(curated.tip, "礼貌请求");
  assert.equal(curated.prefix, "Coffee, ");
  assert.equal(curated.suffix, ".");
  assert.deepEqual([...curated.choices].sort(), ["hello", "please", "thanks"]);

  const termsLine = segment({
    line: "Coffee, please.",
    terms: ["please: polite request"],
  });
  const fromTerms = buildKeywordClozeExercise({
    segment: termsLine,
    allSegments: [termsLine],
    locale: "en",
    translationLocale: "en",
    language: "en",
    seed: "terms",
  });
  assert.ok(fromTerms);
  assert.equal(fromTerms.source, "terms");
  assert.equal(fromTerms.target, "please");
  assert.equal(fromTerms.tip, "polite request");
  assert.equal(fromTerms.choices.includes("please"), true);
  assert.ok(fromTerms.choices.length >= 2 && fromTerms.choices.length <= 4);

  const glossary: GlossaryMap = {
    tenki: { lemma: "天気", reading: "てんき", pos: "noun", senses: [{ "zh-CN": "天气", en: "weather" }] },
    wa: { lemma: "は", reading: "は", pos: "particle", senses: ["topic"] },
  };
  const glossaryLine = segment({
    line: "天気がいい",
    tokens: [{ text: "天気", ref: "tenki" }, { text: "が" }, { text: "いい" }],
  });
  const fromGlossary = buildKeywordClozeExercise({
    segment: glossaryLine,
    allSegments: [glossaryLine],
    glossary,
    locale: "en",
    translationLocale: "zh-CN",
    language: "ja",
    seed: "glossary",
  });
  assert.ok(fromGlossary);
  assert.equal(fromGlossary.source, "glossary");
  assert.equal(fromGlossary.target, "天気");
  assert.equal(fromGlossary.tip, "天气");
  assert.equal(fromGlossary.prefix, "");
  assert.equal(fromGlossary.suffix, "がいい");

  const autoLine = segment({
    line: "I went to the store yesterday morning.",
    translation: { "zh-CN": "我昨天早上去了商店。" },
  });
  const other = segment({ line: "Could you pass the coffee cup?" });
  const auto = buildKeywordClozeExercise({
    segment: autoLine,
    allSegments: [autoLine, other],
    locale: "en",
    translationLocale: "zh-CN",
    language: "en",
    seed: "auto",
  });
  assert.ok(auto);
  assert.equal(auto.source, "auto");
  assert.equal(auto.target, "yesterday");
  assert.equal(auto.choices.includes("yesterday"), true);
  assert.equal(new Set(auto.choices).size, auto.choices.length);
  assert.ok(auto.choices.length >= 2 && auto.choices.length <= 4);
  assert.equal(auto.tip.includes("9 letters"), true);
  assert.equal(auto.prefix + auto.target + auto.suffix, autoLine.line);
});

test("dictation accepts normalized English and Japanese kana readings", () => {
  const english = checkDictation("i went to the store", segment({ line: "I went to the store." }), undefined, "en");
  assert.equal(english.ok, true);
  assert.equal(english.normalizedExpected, "i went to the store");
  assert.equal(english.matchedWords.every((word) => word.matched), true);

  const missed = checkDictation("i went too the store", segment({ line: "I went to the store." }), undefined, "en");
  assert.equal(missed.ok, false);
  assert.equal(missed.matchedWords.find((word) => word.text === "to")?.matched, false);
  assert.equal(missed.matchedWords.find((word) => word.text === "store")?.matched, true);

  const wide = checkDictation("Ｉ　ｗｅｎｔ　ｔｏ　ｔｈｅ　ｓｔｏｒｅ", segment({ line: "I went to the store." }), undefined, "en");
  assert.equal(wide.ok, true);

  const glossary: GlossaryMap = {
    kyou: { lemma: "今日", reading: "きょう", pos: "noun", senses: ["today"] },
    ii: { lemma: "いい", reading: "いい", pos: "adj-i", senses: ["good"] },
    tenki: { lemma: "天気", reading: "てんき", pos: "noun", senses: ["weather"] },
  };
  const japanese = segment({
    line: "今日はいい天気です",
    tokens: [
      { text: "今日", ref: "kyou", reading: "きょう" },
      { text: "は" },
      { text: "いい", ref: "ii" },
      { text: "天気", ref: "tenki", reading: "てんき" },
      { text: "です" },
    ],
  });
  const kana = checkDictation("きょうはいいてんきです", japanese, glossary, "ja");
  assert.equal(kana.ok, true);
  assert.equal(kana.normalizedInput, "きょうはいいてんきです");
  assert.equal(kana.matchedWords.every((word) => word.matched), true);

  const mixed = checkDictation("きょうはいい天気です", japanese, glossary, "ja");
  assert.equal(mixed.ok, true);
  const otherReading = checkDictation("こんにちはいいてんきです", japanese, glossary, "ja");
  assert.equal(otherReading.ok, false);
  assert.equal(otherReading.matchedWords.find((word) => word.text === "今日")?.matched, false);
  const trailing = checkDictation("きょうはいいてんきですよ", japanese, glossary, "ja");
  assert.equal(trailing.ok, false);

  const partial = checkDictation("きょうはわるいてんきです", japanese, glossary, "ja");
  assert.equal(partial.ok, false);
  assert.equal(partial.matchedWords.find((word) => word.text === "今日")?.matched, true);
  assert.equal(partial.matchedWords.find((word) => word.text === "いい")?.matched, false);
  assert.equal(partial.matchedWords.find((word) => word.text === "天気")?.matched, true);
  assert.equal(partial.matchedWords.find((word) => word.text === "です")?.matched, true);

  const katakana = checkDictation("こーひー", segment({ line: "コーヒー" }), undefined, "ja");
  assert.equal(katakana.ok, true);

  const lemmaOnly = segment({
    line: "寒くなります",
    tokens: [
      { text: "寒く", ref: "samui" },
      { text: "なります", ref: "naru" },
    ],
  });
  const lemmaGlossary: GlossaryMap = {
    samui: { lemma: "寒い", reading: "さむい", pos: "adj-i", senses: ["cold"] },
    naru: { lemma: "なる", reading: "なる", pos: "v5r", senses: ["become"] },
  };
  assert.equal(checkDictation("さむいなります", lemmaOnly, lemmaGlossary, "ja").ok, false);
  const pronounced = segment({
    line: "寒くなります",
    tokens: [
      { text: "寒く", ref: "samui", reading: "さむく" },
      { text: "なります", ref: "naru", reading: "なります" },
    ],
  });
  assert.equal(checkDictation("さむくなります", pronounced, lemmaGlossary, "ja").ok, true);
  assert.equal(checkDictation("寒くなります", pronounced, lemmaGlossary, "ja").ok, true);
  assert.equal(checkDictation("さむいなります", pronounced, lemmaGlossary, "ja").ok, false);

  const name = segment({
    line: "田中です",
    tokens: [
      { text: "田中", reading: "たなか" },
      { text: "です" },
    ],
  });
  assert.equal(checkDictation("田中です", name, undefined, "ja").ok, true);
  assert.equal(checkDictation("たなかです", name, undefined, "ja").ok, true);
  assert.equal(checkDictation("タナカです", name, undefined, "ja").ok, true);
  assert.equal(checkDictation("たちゅうです", name, undefined, "ja").ok, false);
});

test("dictation accepts the selected sense spellings and rejects another sense or reading", () => {
  const glossary: GlossaryMap = {
    katai: {
      lemma: "堅い",
      reading: "かたい",
      pos: "adj-i",
      senses: [
        { en: "hard", spellings: ["硬い", "固い"] },
        { en: "firm", spellings: ["堅い"] },
      ],
    },
    oishii: {
      lemma: "おいしい",
      reading: "おいしい",
      pos: "adj-i",
      senses: [{ en: "delicious", spellings: ["美味しい"] }],
    },
    soba: {
      lemma: "そば",
      reading: "そば",
      pos: "noun",
      senses: [{ en: "soba", spellings: ["蕎麦"] }],
    },
    yuumei: {
      lemma: "有名",
      reading: "ゆうめい",
      pos: "adj-na",
      senses: [{ en: "famous", spellings: ["有名"] }],
    },
    iu: {
      lemma: "言う",
      reading: "いう",
      pos: "v5u",
      senses: [{ en: "to say", spellings: ["言う"] }],
    },
  };
  const line = segment({
    line: "硬い蕎麦が有名です",
    tokens: [
      { text: "硬い", ref: "katai", senseIndex: 0, reading: "かたい" },
      { text: "蕎麦", ref: "soba", senseIndex: 0, reading: "そば" },
      { text: "が" },
      { text: "有名", ref: "yuumei", senseIndex: 0, reading: "ゆうめい" },
      { text: "です" },
    ],
  });
  assert.equal(checkDictation("かたいそばがゆうめいです", line, glossary, "ja").ok, true);
  assert.equal(checkDictation("固い蕎麦が有名です", line, glossary, "ja").ok, true);
  assert.equal(checkDictation("堅い蕎麦が有名です", line, glossary, "ja").ok, false);
  assert.equal(checkDictation("かたいそばがゆうみょうです", line, glossary, "ja").ok, false);

  const kana = segment({
    line: "おいしいそば",
    tokens: [
      { text: "おいしい", ref: "oishii", senseIndex: 0 },
      { text: "そば", ref: "soba", senseIndex: 0 },
    ],
  });
  assert.equal(checkDictation("美味しい蕎麦", kana, glossary, "ja").ok, true);
  assert.equal(checkDictation("おいしいそば", kana, glossary, "ja").ok, true);

  const firm = segment({
    line: "堅い",
    tokens: [{ text: "堅い", ref: "katai", senseIndex: 1, reading: "かたい" }],
  });
  assert.equal(checkDictation("かたい", firm, glossary, "ja").ok, true);
  assert.equal(checkDictation("硬い", firm, glossary, "ja").ok, false);

  const ba = segment({
    line: "いえば",
    tokens: [{ text: "いえば", ref: "iu", formId: "ba", senseIndex: 0 }],
  });
  assert.equal(checkDictation("言えば", ba, glossary, "ja").ok, true);
  assert.equal(checkDictation("いう", ba, glossary, "ja").ok, false);

  const unindexed = segment({
    line: "おいしい",
    tokens: [{ text: "おいしい", ref: "oishii" }],
  });
  assert.equal(checkDictation("美味しい", unindexed, glossary, "ja").ok, false);
});

test("dictation blocks keep function words separate and grade each block", () => {
  const english = segment({ line: "I went to the store." });
  const englishBlocks = buildDictationBlocks(english, undefined, "en");
  assert.deepEqual(
    englishBlocks.map((block) => block.expected),
    ["I", "went", "to", "the", "store"],
  );
  assert.deepEqual(buildWordTileExercise(english, "en").answer, ["I", "went to the", "store"]);
  assert.equal(englishBlocks.every((block) => block.kanaExpected === undefined), true);
  assert.equal(englishBlocks.every((block) => PUNCT.test(block.expected) === false), true);

  const phrase = segment({
    line: "I went to the store.",
    tokens: [{ text: "I " }, { text: "went to the" }, { text: " store." }],
  });
  assert.deepEqual(
    buildDictationBlocks(phrase, undefined, "en").map((block) => block.expected),
    ["I", "went", "to", "the", "store"],
  );

  const connectors = buildDictationBlocks(segment({ line: "I don't want a check-in." }), undefined, "en");
  assert.deepEqual(
    connectors.map((block) => block.expected),
    ["I", "don't", "want", "a", "check-in"],
  );

  const glossary: GlossaryMap = {
    kyou: { lemma: "今日", reading: "きょう", pos: "noun", senses: ["today"] },
    ii: { lemma: "いい", reading: "いい", pos: "adj-i", senses: ["good"] },
    tenki: { lemma: "天気", reading: "てんき", pos: "noun", senses: ["weather"] },
  };
  const japanese = segment({
    line: "今日はいい天気です",
    tokens: [
      { text: "今日", ref: "kyou", reading: "きょう" },
      { text: "は" },
      { text: "いい", ref: "ii" },
      { text: "天気", ref: "tenki", reading: "てんき" },
      { text: "です" },
    ],
  });
  const japaneseBlocks = buildDictationBlocks(japanese, glossary, "ja");
  assert.deepEqual(
    japaneseBlocks.map((block) => block.expected),
    ["今日", "は", "いい", "天気", "です"],
  );
  assert.deepEqual(
    japaneseBlocks.map((block) => block.kanaExpected),
    ["きょう", undefined, undefined, "てんき", undefined],
  );
  assert.equal(checkDictationBlocks(["今日", "は", "いい", "天気", "です"], japaneseBlocks).ok, true);
  assert.equal(checkDictationBlocks(["きょう", "は", "イイ", "てんき", "デス"], japaneseBlocks).ok, true);
  const missed = checkDictationBlocks(["今日", "が", "いい", "天気", "ます"], japaneseBlocks);
  assert.equal(missed.ok, false);
  assert.deepEqual(
    missed.blocks.map((block) => block.matched),
    [true, false, true, true, false],
  );
  assert.equal(missed.blocks[1].input, "が");

  const glued = segment({
    line: "部屋がきれいだ",
    tokens: [{ text: "部屋が" }, { text: "きれいだ" }],
  });
  assert.deepEqual(
    buildDictationBlocks(glued, undefined, "ja").map((block) => block.expected),
    ["部屋", "が", "きれい", "だ"],
  );

  const longLine = "one two three four five six seven eight nine ten eleven twelve";
  const longBlocks = buildDictationBlocks(segment({ line: longLine }), undefined, "en");
  assert.deepEqual(
    longBlocks.map((block) => block.expected),
    longLine.split(" "),
  );
  assert.ok(longBlocks.length > 9);
  assert.ok(buildWordTileExercise(segment({ line: longLine }), "en").answer.length <= 9);

  const store = englishBlocks[4];
  assert.equal(isDictationBlockMatch("store", store), true);
  assert.equal(isDictationBlockMatch("Store", store), true);
  assert.equal(isDictationBlockMatch("ＳＴＯＲＥ", store), true);
  assert.equal(isDictationBlockMatch("", store), false);
  assert.equal(isDictationBlockMatch("   ", store), false);
  const tenki = japaneseBlocks[3];
  assert.equal(isDictationBlockMatch("天気", tenki), true);
  assert.equal(isDictationBlockMatch("てんき", tenki), true);
  assert.equal(isDictationBlockMatch("テンキ", tenki), true);
  assert.equal(isDictationBlockMatch("きょう", japaneseBlocks[0]), true);
  assert.equal(isDictationBlockMatch("", japaneseBlocks[0]), false);
  assert.equal(checkDictationBlocks(["", "", "", "", ""], japaneseBlocks).ok, false);
});

test("challenge sentence selection skips short filler lines and prefers marked hard sentences", () => {
  const segments = [
    segment({ line: "はい", startMs: 0, endMs: 400 }),
    segment({ line: "ありがとうございます", startMs: 400, endMs: 1600 }),
    segment({
      line: "今日はいい天気ですね",
      startMs: 1600,
      endMs: 5200,
      tokens: [{ text: "今日" }, { text: "は" }, { text: "いい" }, { text: "天気" }, { text: "です" }, { text: "ね" }],
    }),
    segment({ line: "OK", startMs: 5200, endMs: 5600 }),
  ];
  assert.equal(pickChallengeSentenceIndex(segments, [], "seed-a"), 2);
  assert.equal(pickChallengeSentenceIndex(segments, [0], "seed-a"), 0);
  assert.equal(pickChallengeSentenceIndex(segments, [0, 99, -1], "seed-a"), 0);
  assert.equal(pickChallengeSentenceIndex([], [], "seed-a"), 0);

  const tied = [
    segment({ line: "The weather is nice today.", startMs: 0, endMs: 4000 }),
    segment({ line: "Where is the train station?", startMs: 4000, endMs: 8000 }),
  ];
  const first = pickChallengeSentenceIndex(tied, [], "alpha");
  assert.equal(pickChallengeSentenceIndex(tied, [], "alpha"), first);
  assert.ok(first === 0 || first === 1);
});
