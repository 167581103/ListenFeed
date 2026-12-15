import assert from "node:assert/strict";
import test from "node:test";
import type { TranscriptLine } from "../lib/feed-types";
import { parseToolCall } from "../lib/mcp-contract";
import {
  deleteVocabOccurrencesForCard,
  extractCardOccurrences,
  queryVocabOccurrences,
  replaceVocabOccurrences,
} from "../lib/vocab-occurrences";
import type { VocabDb } from "../lib/vocab-registry";
import type { GlossaryMap } from "../lib/word-lookup";

interface MockVocabRow {
  id: string;
  visibility: "public" | "private";
  owner_id: string | null;
  canonical_key: string;
  language: string;
  lemma: string;
  reading: string;
  pos: string;
  homonym_id: number;
  senses: unknown[];
}

interface MockCardRow {
  id: string;
  external_id: string;
  visibility: "public" | "private";
  owner_id: string | null;
  status: "draft" | "published" | "archived";
  published_seq: number | null;
  question: string;
  card_data: Record<string, unknown> | null;
  content_hash: string;
  webm_byte_size: number | null;
}

interface MockOccurrenceRow {
  vocab_id: string;
  feed_item_id: string;
  visibility: "public" | "private";
  owner_id: string | null;
  line_position: number;
  token_index: number;
  surface: string;
  form_id: string | null;
  sense_index: number;
  line_text: string;
  line_translation: unknown;
  start_ms: number | null;
  end_ms: number | null;
}

function createMockDb(seed: {
  vocab: MockVocabRow[];
  cards: MockCardRow[];
  occurrences?: MockOccurrenceRow[];
}) {
  const vocab = [...seed.vocab];
  const cards = [...seed.cards];
  const occurrences: MockOccurrenceRow[] = [...(seed.occurrences ?? [])];

  const db: VocabDb = {
    query: async (sql, params = []) => {
      if (sql.includes("DELETE FROM vocab_occurrences")) {
        const feedItemId = params[0] as string;
        for (let i = occurrences.length - 1; i >= 0; i -= 1) {
          if (occurrences[i].feed_item_id === feedItemId) occurrences.splice(i, 1);
        }
        return [];
      }

      if (sql.includes("INSERT INTO vocab_occurrences")) {
        const stride = 13;
        for (let i = 0; i < params.length; i += stride) {
          occurrences.push({
            vocab_id: params[i] as string,
            feed_item_id: params[i + 1] as string,
            visibility: params[i + 2] as "public" | "private",
            owner_id: (params[i + 3] as string | null) ?? null,
            line_position: params[i + 4] as number,
            token_index: params[i + 5] as number,
            surface: params[i + 6] as string,
            form_id: (params[i + 7] as string | null) ?? null,
            sense_index: params[i + 8] as number,
            line_text: params[i + 9] as string,
            line_translation: params[i + 10] ? JSON.parse(params[i + 10] as string) : null,
            start_ms: (params[i + 11] as number | null) ?? null,
            end_ms: (params[i + 12] as number | null) ?? null,
          });
        }
        return [];
      }

      if (sql.includes("FROM vocab_entries") && sql.includes("WHERE id = $1")) {
        const id = params[0] as string;
        const ownerId = params.length > 1 ? (params[1] as string) : null;
        return vocab
          .filter(
            (v) =>
              v.id === id &&
              (v.visibility === "public" || (ownerId !== null && v.visibility === "private" && v.owner_id === ownerId)),
          )
          .map((v) => ({ ...v }));
      }

      if (sql.includes("FROM vocab_entries") && sql.includes("WHERE canonical_key = $1")) {
        const key = params[0] as string;
        const ownerId = params.length > 1 ? (params[1] as string) : null;
        const matches = vocab.filter(
          (v) =>
            v.canonical_key === key &&
            (v.visibility === "public" || (ownerId !== null && v.visibility === "private" && v.owner_id === ownerId)),
        );
        matches.sort((a, b) => (a.visibility === "private" ? 0 : 1) - (b.visibility === "private" ? 0 : 1));
        return matches.slice(0, 1).map((v) => ({ ...v }));
      }

      if (sql.includes("FROM vocab_occurrences o") && sql.includes("JOIN feed_items fi")) {
        const vocabId = params[0] as string;
        const ownerId = params.length > 1 ? (params[1] as string) : null;
        const rows: Record<string, unknown>[] = [];
        for (const occ of occurrences) {
          if (occ.vocab_id !== vocabId) continue;
          const card = cards.find((c) => c.id === occ.feed_item_id);
          if (!card || card.status !== "published") continue;
          const visible =
            card.visibility === "public" ||
            (ownerId !== null && card.visibility === "private" && card.owner_id === ownerId);
          if (!visible) continue;
          rows.push({
            feed_item_id: card.id,
            external_id: card.external_id,
            published_seq: card.published_seq,
            visibility: card.visibility,
            owner_id: card.owner_id,
            question: card.question,
            card_data: card.card_data,
            content_hash: card.content_hash,
            webm_byte_size: card.webm_byte_size,
            line_position: occ.line_position,
            token_index: occ.token_index,
            surface: occ.surface,
            form_id: occ.form_id,
            sense_index: occ.sense_index,
            line_text: occ.line_text,
            line_translation: occ.line_translation,
            start_ms: occ.start_ms,
            end_ms: occ.end_ms,
          });
        }
        return rows;
      }

      throw new Error(`Unexpected SQL in mock DB: ${sql}`);
    },
  };

  return { db, occurrences };
}

test("extractCardOccurrences extracts only clickable tokens with a canonical vocabId", () => {
  const glossary: GlossaryMap = {
    naru: {
      vocabId: "vocab-naru",
      lemma: "なる",
      reading: "なる",
      pos: "verb",
      senses: [{ "zh-CN": "成为" }, { "zh-CN": "到了" }],
    },
    unlinked: {
      lemma: "神社",
      reading: "じんじゃ",
      pos: "noun",
      senses: [{ "zh-CN": "神社" }],
    },
  };

  const transcript: TranscriptLine[] = [
    {
      speaker: "Narrator",
      line: "秋になると神社へ行く。",
      translation: { "zh-CN": "一到秋天就去神社。", en: "When autumn comes, I visit the shrine." },
      terms: [],
      startMs: 1200,
      endMs: 4100,
      tokens: [
        { text: "秋に" },
        { text: "なる", ref: "naru", formId: "dictionary", senseIndex: 1 },
        { text: "と" },
        { text: "神社", ref: "unlinked" },
        { text: "へ行く。" },
      ],
    },
  ];

  const rows = extractCardOccurrences(glossary, transcript);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    vocabId: "vocab-naru",
    linePosition: 0,
    tokenIndex: 1,
    surface: "なる",
    formId: "dictionary",
    senseIndex: 1,
    lineText: "秋になると神社へ行く。",
    lineTranslation: { "zh-CN": "一到秋天就去神社。", en: "When autumn comes, I visit the shrine." },
    startMs: 1200,
    endMs: 4100,
  });
});

test("replaceVocabOccurrences replaces existing rows and deleteVocabOccurrencesForCard clears them", async () => {
  const { db, occurrences } = createMockDb({ vocab: [], cards: [] });
  const glossary: GlossaryMap = {
    naru: {
      vocabId: "vocab-naru",
      lemma: "なる",
      reading: "なる",
      pos: "verb",
      senses: [{ "zh-CN": "成为" }],
    },
  };

  const first = await replaceVocabOccurrences(db, {
    feedItemId: "card-1",
    visibility: "public",
    ownerId: null,
    glossary,
    transcript: [
      {
        speaker: "A",
        line: "静かになる。",
        terms: [],
        tokens: [{ text: "静かに" }, { text: "なる", ref: "naru", formId: "dictionary" }, { text: "。" }],
      },
    ],
  });
  assert.equal(first.count, 1);
  assert.equal(occurrences.length, 1);

  const replaced = await replaceVocabOccurrences(db, {
    feedItemId: "card-1",
    visibility: "public",
    ownerId: null,
    glossary,
    transcript: [
      {
        speaker: "A",
        line: "静かになった。",
        terms: [],
        tokens: [{ text: "静かに" }, { text: "なった", ref: "naru", formId: "ta" }, { text: "。" }],
      },
    ],
  });
  assert.equal(replaced.count, 1);
  assert.equal(occurrences.length, 1);
  assert.equal(occurrences[0].surface, "なった");
  assert.equal(occurrences[0].form_id, "ta");

  await deleteVocabOccurrencesForCard(db, "card-1");
  assert.equal(occurrences.length, 0);
});

test("queryVocabOccurrences ranks cross-card > same sense > recency, deduplicates same line, and respects visibility", async () => {
  const { db } = createMockDb({
    vocab: [
      {
        id: "vocab-naru",
        visibility: "public",
        owner_id: null,
        canonical_key: "ja:なる:なる:verb",
        language: "ja",
        lemma: "なる",
        reading: "なる",
        pos: "verb",
        homonym_id: 0,
        senses: [{ "zh-CN": "成为" }, { "zh-CN": "到了" }],
      },
    ],
    cards: [
      {
        id: "card-25",
        external_id: "jp-25",
        visibility: "public",
        owner_id: null,
        status: "published",
        published_seq: 25,
        question: "戸隠神社",
        card_data: { title: { "zh-CN": "户隐神社", ja: "戸隠神社" } },
        content_hash: "hash25",
        webm_byte_size: 1024,
      },
      {
        id: "card-30",
        external_id: "jp-30",
        visibility: "public",
        owner_id: null,
        status: "published",
        published_seq: 30,
        question: "京都の秋",
        card_data: { title: "京都の秋" },
        content_hash: "hash30",
        webm_byte_size: null,
      },
      {
        id: "card-draft",
        external_id: "jp-draft",
        visibility: "public",
        owner_id: null,
        status: "draft",
        published_seq: null,
        question: "Draft",
        card_data: { title: "Draft" },
        content_hash: "hashdraft",
        webm_byte_size: null,
      },
      {
        id: "card-other-private",
        external_id: "jp-other",
        visibility: "private",
        owner_id: "user-2",
        status: "published",
        published_seq: 99,
        question: "Secret",
        card_data: { title: "Secret" },
        content_hash: "hashsecret",
        webm_byte_size: null,
      },
    ],
    occurrences: [
      // Current sentence on card-25 line 0 (should be excluded)
      {
        vocab_id: "vocab-naru",
        feed_item_id: "card-25",
        visibility: "public",
        owner_id: null,
        line_position: 0,
        token_index: 2,
        surface: "なる",
        form_id: "dictionary",
        sense_index: 1,
        line_text: "秋になると山が赤くなる。",
        line_translation: "一到秋天山就变红。",
        start_ms: 0,
        end_ms: 2000,
      },
      // Another sentence on card-25 (sameCard: true, same sense)
      {
        vocab_id: "vocab-naru",
        feed_item_id: "card-25",
        visibility: "public",
        owner_id: null,
        line_position: 4,
        token_index: 3,
        surface: "なって",
        form_id: "te",
        sense_index: 1,
        line_text: "夕方になって冷えてきた。",
        line_translation: "到了傍晚变冷了。",
        start_ms: 8000,
        end_ms: 10000,
      },
      // Repeated appearance on card-30 line 1: token 1 has sense 0, token 5 has sense 1
      {
        vocab_id: "vocab-naru",
        feed_item_id: "card-30",
        visibility: "public",
        owner_id: null,
        line_position: 1,
        token_index: 1,
        surface: "なり",
        form_id: "masu_stem",
        sense_index: 0,
        line_text: "静かになり、夜になると星が見える。",
        line_translation: "安静下来，一到夜晚就能看见星星。",
        start_ms: 1000,
        end_ms: 3500,
      },
      {
        vocab_id: "vocab-naru",
        feed_item_id: "card-30",
        visibility: "public",
        owner_id: null,
        line_position: 1,
        token_index: 5,
        surface: "なる",
        form_id: "dictionary",
        sense_index: 1,
        line_text: "静かになり、夜になると星が見える。",
        line_translation: "安静下来，一到夜晚就能看见星星。",
        start_ms: 1000,
        end_ms: 3500,
      },
      // Draft card & another user's private card (both must be filtered out)
      {
        vocab_id: "vocab-naru",
        feed_item_id: "card-draft",
        visibility: "public",
        owner_id: null,
        line_position: 0,
        token_index: 0,
        surface: "なる",
        form_id: null,
        sense_index: 1,
        line_text: "Draft line",
        line_translation: null,
        start_ms: null,
        end_ms: null,
      },
      {
        vocab_id: "vocab-naru",
        feed_item_id: "card-other-private",
        visibility: "private",
        owner_id: "user-2",
        line_position: 0,
        token_index: 0,
        surface: "なる",
        form_id: null,
        sense_index: 1,
        line_text: "Secret line",
        line_translation: null,
        start_ms: null,
        end_ms: null,
      },
    ],
  });

  const result = await queryVocabOccurrences(
    db,
    { ownerId: "user-1", includePrivate: true },
    {
      key: "ja:なる:なる:verb",
      senseIndex: 1,
      excludeExternalId: "jp-25",
      excludeLinePosition: 0,
      limit: 5,
    },
  );

  assert.ok(result);
  assert.equal(result.vocab.vocabId, "vocab-naru");
  assert.equal(result.totalCount, 4);
  assert.equal(result.cardCount, 2);
  assert.equal(result.occurrences.length, 2);
  assert.equal(result.occurrences[0].externalId, "jp-30");
  assert.equal(result.occurrences[0].sameCard, false);
  assert.equal(result.occurrences[0].senseIndex, 1);
  assert.equal(result.occurrences[0].surface, "なる");
  assert.equal(result.occurrences[0].audio.mp3, "/audio/hash30/speech.mp3");
  assert.equal(result.occurrences[1].externalId, "jp-25");
  assert.equal(result.occurrences[1].sameCard, true);
  assert.equal(result.occurrences[1].linePosition, 4);
  assert.deepEqual(result.occurrences[1].cardTitle, { "zh-CN": "户隐神社", ja: "戸隠神社" });

  // senseGroups preserves both senses even when they occurred on the exact same line (card-30 line 1)
  assert.equal(result.senseGroups.length, 2);
  assert.equal(result.senseGroups[0].senseIndex, 0);
  assert.equal(result.senseGroups[0].totalCount, 1);
  assert.equal(result.senseGroups[0].occurrences[0].surface, "なり");
  assert.equal(result.senseGroups[1].senseIndex, 1);
  assert.equal(result.senseGroups[1].totalCount, 2);
  assert.equal(result.senseGroups[1].occurrences[0].externalId, "jp-30");
  assert.equal(result.senseGroups[1].occurrences[1].externalId, "jp-25");
});

test("queryVocabOccurrences respects perSenseLimit without starving minority senses and supports onlySense", async () => {
  const { db } = createMockDb({
    vocab: [
      {
        id: "vocab-ni",
        visibility: "public",
        owner_id: null,
        canonical_key: "ja:に:に:particle",
        language: "ja",
        lemma: "に",
        reading: "に",
        pos: "particle",
        homonym_id: 0,
        senses: [{ "zh-CN": "结果" }, { "zh-CN": "位置" }],
      },
    ],
    cards: [
      {
        id: "card-1",
        external_id: "jp-1",
        visibility: "public",
        owner_id: null,
        status: "published",
        published_seq: 1,
        question: "Card 1",
        card_data: { title: "Card 1" },
        content_hash: "h1",
        webm_byte_size: null,
      },
      {
        id: "card-2",
        external_id: "jp-2",
        visibility: "public",
        owner_id: null,
        status: "published",
        published_seq: 2,
        question: "Card 2",
        card_data: { title: "Card 2" },
        content_hash: "h2",
        webm_byte_size: null,
      },
    ],
    occurrences: [
      // 5 sentences for sense 0
      ...[0, 1, 2, 3, 4].map((linePos) => ({
        vocab_id: "vocab-ni",
        feed_item_id: "card-2",
        visibility: "public" as const,
        owner_id: null,
        line_position: linePos,
        token_index: 1,
        surface: "に",
        form_id: null,
        sense_index: 0,
        line_text: `Sense 0 line ${linePos}`,
        line_translation: null,
        start_ms: null,
        end_ms: null,
      })),
      // 2 sentences for sense 1
      ...[0, 1].map((linePos) => ({
        vocab_id: "vocab-ni",
        feed_item_id: "card-1",
        visibility: "public" as const,
        owner_id: null,
        line_position: linePos,
        token_index: 2,
        surface: "に",
        form_id: null,
        sense_index: 1,
        line_text: `Sense 1 line ${linePos}`,
        line_translation: null,
        start_ms: null,
        end_ms: null,
      })),
    ],
  });

  // Even when global limit is 3, sense 1 is NOT starved inside senseGroups
  const grouped = await queryVocabOccurrences(
    db,
    { ownerId: null, includePrivate: false },
    { vocabId: "vocab-ni", senseIndex: 0, limit: 3, perSenseLimit: 3 },
  );
  assert.ok(grouped);
  assert.equal(grouped.senseGroups.length, 2);
  assert.equal(grouped.senseGroups[0].senseIndex, 0);
  assert.equal(grouped.senseGroups[0].totalCount, 5);
  assert.equal(grouped.senseGroups[0].occurrences.length, 3);
  assert.equal(grouped.senseGroups[1].senseIndex, 1);
  assert.equal(grouped.senseGroups[1].totalCount, 2);
  assert.equal(grouped.senseGroups[1].occurrences.length, 2);

  // onlySense=true returns all occurrences for sense 0 when expanding "Show all"
  const onlyZero = await queryVocabOccurrences(
    db,
    { ownerId: null, includePrivate: false },
    { vocabId: "vocab-ni", senseIndex: 0, onlySense: true, limit: 50, perSenseLimit: 50 },
  );
  assert.ok(onlyZero);
  assert.equal(onlyZero.senseGroups.length, 1);
  assert.equal(onlyZero.senseGroups[0].senseIndex, 0);
  assert.equal(onlyZero.senseGroups[0].totalCount, 5);
  assert.equal(onlyZero.senseGroups[0].occurrences.length, 5);
});

test("parseToolCall validates get_vocab_occurrences", () => {
  const missing = parseToolCall("get_vocab_occurrences", {});
  assert.equal(missing.ok, false);

  const byKey = parseToolCall("get_vocab_occurrences", {
    key: "ja:なる:なる:verb",
    senseIndex: 0,
    limit: 12,
  });
  assert.equal(byKey.ok, true);
  if (byKey.ok && byKey.tool.name === "get_vocab_occurrences") {
    assert.equal(byKey.tool.key, "ja:なる:なる:verb");
    assert.equal(byKey.tool.senseIndex, 0);
    assert.equal(byKey.tool.limit, 12);
  }

  const badUuid = parseToolCall("get_vocab_occurrences", { vocabId: "not-a-uuid" });
  assert.equal(badUuid.ok, false);
});
