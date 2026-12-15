import assert from "node:assert/strict";
import test from "node:test";
import { parseToolCall } from "../lib/mcp-contract";
import {
  lookupVocabEntries,
  syncGlossaryToRegistry,
  VocabSyncError,
  type VocabDb,
} from "../lib/vocab-registry";
import { mergeVocabSenses, remapTokensSenseIndex } from "../lib/word-lookup";

const audioAssetId = "11111111-1111-1111-1111-111111111111";
const OWNER_A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";

type StoredEntry = {
  id: string;
  visibility: "public" | "private";
  owner_id: string | null;
  language: string;
  lemma: string;
  reading: string;
  pos: string;
  homonym_id: number;
  canonical_key: string;
  senses: unknown;
  forms: unknown;
  external_ref: string | null;
};

type StoredAlias = {
  vocab_id: string;
  visibility: "public" | "private";
  owner_id: string | null;
  language: string;
  alias_text: string;
  alias_kind: string;
};

function createMemoryVocabDb() {
  const entries: StoredEntry[] = [];
  const aliases: StoredAlias[] = [];
  let seq = 1;

  const nextId = () => `00000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`;

  const matchesScope = (
    row: { visibility: string; owner_id: string | null },
    hasPrivateParam: boolean,
    ownerParam: string | null,
  ) => {
    if (row.visibility === "public" && row.owner_id === null) return true;
    return hasPrivateParam && row.visibility === "private" && row.owner_id === ownerParam;
  };

  const db: VocabDb = {
    async query(text, params = []) {
      const sql = text.replace(/\s+/g, " ").trim();

      // lookupVocabEntries: direct match on vocab_entries
      if (sql.startsWith("SELECT v.id, v.visibility") && sql.includes("FROM vocab_entries v") && !sql.includes("JOIN")) {
        const language = String(params[0]);
        const texts = new Set(params[1] as string[]);
        const hasPrivate = params.length >= 3;
        const owner = hasPrivate ? (params[2] as string | null) : null;
        return entries.filter(
          (row) =>
            row.language === language &&
            matchesScope(row, hasPrivate, owner) &&
            (texts.has(row.lemma) || (row.reading !== "" && texts.has(row.reading))),
        );
      }

      // lookupVocabEntries: alias match
      if (sql.startsWith("SELECT a.alias_text, v.id")) {
        const language = String(params[0]);
        const texts = new Set(params[1] as string[]);
        const hasPrivate = params.length >= 3;
        const owner = hasPrivate ? (params[2] as string | null) : null;
        const out: Record<string, unknown>[] = [];
        for (const alias of aliases) {
          if (alias.language !== language || !texts.has(alias.alias_text)) continue;
          const entry = entries.find((item) => item.id === alias.vocab_id);
          if (!entry || !matchesScope(entry, hasPrivate, owner)) continue;
          out.push({ ...entry, alias_text: alias.alias_text });
        }
        return out;
      }

      // findVocabById
      if (sql.includes("WHERE id = $1::uuid")) {
        const id = String(params[0]);
        const owner = (params[1] as string | null) ?? null;
        return entries.filter(
          (row) =>
            row.id === id &&
            ((row.visibility === "public" && row.owner_id === null) ||
              (row.visibility === "private" && row.owner_id === owner)),
        );
      }

      // findVocabByNaturalKey
      if (sql.includes("AND lemma = $4 AND reading = $5 AND pos = $6 AND homonym_id = $7")) {
        const [vis, owner, lang, lemma, reading, pos, homonymId] = params;
        return entries.filter(
          (row) =>
            row.visibility === vis &&
            row.owner_id === (owner ?? null) &&
            row.language === lang &&
            row.lemma === lemma &&
            row.reading === reading &&
            row.pos === pos &&
            row.homonym_id === homonymId,
        );
      }

      // findUniqueAliasMatch
      if (sql.includes("FROM vocab_aliases a JOIN vocab_entries v") && sql.includes("AND a.alias_text = $4")) {
        const [vis, owner, lang, aliasText, pos, reading] = params;
        const out: Record<string, unknown>[] = [];
        for (const alias of aliases) {
          if (
            alias.visibility !== vis ||
            alias.owner_id !== (owner ?? null) ||
            alias.language !== lang ||
            alias.alias_text !== aliasText
          ) {
            continue;
          }
          const entry = entries.find((item) => item.id === alias.vocab_id);
          if (!entry || entry.pos !== pos) continue;
          if (reading !== "" && entry.reading !== "" && entry.reading !== reading) continue;
          out.push({ ...entry });
        }
        return out.slice(0, 2);
      }

      // insertVocabRow
      if (sql.startsWith("INSERT INTO vocab_entries")) {
        const [vis, owner, lang, lemma, reading, pos, homonymId, canonicalKey, sensesJson, formsJson, externalRef] =
          params;
        const existing = entries.find(
          (row) =>
            row.visibility === vis &&
            row.owner_id === (owner ?? null) &&
            row.language === lang &&
            row.lemma === lemma &&
            row.reading === reading &&
            row.pos === pos &&
            row.homonym_id === homonymId,
        );
        if (existing) {
          return [{ ...existing, existed_before: true }];
        }
        const created: StoredEntry = {
          id: nextId(),
          visibility: vis as "public" | "private",
          owner_id: (owner as string | null) ?? null,
          language: String(lang),
          lemma: String(lemma),
          reading: String(reading),
          pos: String(pos),
          homonym_id: Number(homonymId),
          canonical_key: String(canonicalKey),
          senses: JSON.parse(String(sensesJson)),
          forms: formsJson ? JSON.parse(String(formsJson)) : null,
          external_ref: (externalRef as string | null) ?? null,
        };
        entries.push(created);
        return [{ ...created, existed_before: false }];
      }

      // update vocab_entries
      if (sql.startsWith("UPDATE vocab_entries")) {
        const [id, sensesJson, formsJson, externalRef] = params;
        const row = entries.find((item) => item.id === id);
        if (row) {
          row.senses = JSON.parse(String(sensesJson));
          row.forms = formsJson ? JSON.parse(String(formsJson)) : null;
          row.external_ref = (externalRef as string | null) ?? null;
        }
        return [];
      }

      // insert vocab_aliases
      if (sql.startsWith("INSERT INTO vocab_aliases")) {
        const [vocabId, vis, owner, lang, aliasText, aliasKind] = params;
        const dup = aliases.some((item) => item.vocab_id === vocabId && item.alias_text === aliasText);
        if (!dup) {
          aliases.push({
            vocab_id: String(vocabId),
            visibility: vis as "public" | "private",
            owner_id: (owner as string | null) ?? null,
            language: String(lang),
            alias_text: String(aliasText),
            alias_kind: String(aliasKind),
          });
        }
        return [];
      }

      throw new Error(`Unhandled SQL in memory VocabDb: ${sql}`);
    },
  };

  return { db, entries, aliases };
}

test("mergeVocabSenses preserves existing indices, enriches missing locales, and appends new senses", () => {
  const existing = [
    { "zh-CN": "表示变化的结果", en: "marks result" },
    { "zh-CN": "表示附着位置" },
  ];
  const incoming = [
    { "zh-CN": "表示动作发生的时间点", en: "marks time point" },
    { "zh-CN": "表示附着位置", en: "marks location", ja: "付着の場所" },
  ];

  const merged = mergeVocabSenses(existing, incoming);
  assert.equal(merged.changed, true);
  assert.deepEqual(merged.indexMap, [2, 1]);
  assert.equal(merged.senses.length, 3);
  assert.deepEqual(merged.senses[1], {
    "zh-CN": "表示附着位置",
    en: "marks location",
    ja: "付着の場所",
  });

  const remapped = remapTokensSenseIndex(
    [
      { text: "に", ref: "ni", senseIndex: 0 },
      { text: "に", ref: "ni", senseIndex: 1 },
    ],
    new Map([["ni", merged.indexMap]]),
  );
  assert.deepEqual(
    remapped?.map((t) => t.senseIndex),
    [2, 1],
  );
});

test("upsert_card rejects duplicate lexemes within the same card unless disambiguated by homonymId", () => {
  const baseData = {
    title: { en: "Homonyms", "zh-CN": "同形词" },
    presentation: { kind: "article" },
    tasks: [],
  };

  const dup = parseToolCall("upsert_card", {
    externalId: "dup-lexeme",
    visibility: "private",
    tags: [],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId,
    data: baseData,
    glossary: {
      naru_1: { lemma: "なる", reading: "なる", pos: "v5r", senses: [{ en: "to become" }] },
      naru_2: { lemma: "なる", reading: "なる", pos: "v5r", senses: [{ en: "to reach a season" }] },
    },
    transcript: [],
  });
  assert.equal(dup.ok, false);
  if (!dup.ok) assert.equal(dup.error.code, "INVALID_TEMPLATE_DATA");

  const disambiguated = parseToolCall("upsert_card", {
    externalId: "true-homonym",
    visibility: "private",
    tags: [],
    templateId: "composite",
    templateVersion: 1,
    audioAssetId,
    data: baseData,
    glossary: {
      hashi_bridge: { lemma: "はし", reading: "はし", pos: "noun", senses: [{ en: "bridge" }] },
      hashi_chopsticks: {
        lemma: "はし",
        reading: "はし",
        pos: "noun",
        homonymId: 1,
        senses: [{ en: "chopsticks" }],
      },
    },
    transcript: [],
  });
  assert.equal(disambiguated.ok, true);
});

test("lookup_vocab parses valid queries and rejects invalid language, pos, or empty candidates", () => {
  const ok = parseToolCall("lookup_vocab", {
    language: "JA",
    visibility: "private",
    candidates: [{ text: "きれい" }, { text: "きる", reading: "きる", pos: "v5r" }],
  });
  assert.equal(ok.ok, true);
  if (ok.ok && ok.tool.name === "lookup_vocab") {
    assert.equal(ok.tool.language, "ja");
    assert.equal(ok.tool.candidates.length, 2);
  }

  assert.equal(parseToolCall("lookup_vocab", { language: "ja", candidates: [] }).ok, false);
  assert.equal(parseToolCall("lookup_vocab", { language: "123", candidates: [{ text: "a" }] }).ok, false);
  assert.equal(
    parseToolCall("lookup_vocab", { language: "ja", candidates: [{ text: "a", pos: "invalid" }] }).ok,
    false,
  );
});

test("syncGlossaryToRegistry auto-aligns kana alias, appends senses without shifting old indices, and powers lookupVocabEntries", async () => {
  const { db, entries, aliases } = createMemoryVocabDb();

  // Card 1 introduces canonical 綺麗 (きれい, adj-na) with 1 sense
  const card1 = await syncGlossaryToRegistry(db, {
    visibility: "private",
    ownerId: OWNER_A,
    language: "ja",
    glossary: {
      kirei: {
        lemma: "綺麗",
        reading: "きれい",
        pos: "adj-na",
        senses: [{ "zh-CN": "美丽", en: "beautiful" }],
      },
    },
    transcript: [
      {
        speaker: "A",
        line: "きれいな景色",
        terms: [],
        tokens: [{ text: "きれいな", ref: "kirei", formId: "na_rentai", senseIndex: 0 }, { text: "景色" }],
      },
    ],
    data: {},
  });

  assert.deepEqual(card1.stats, { matched: 0, created: 1 });
  const kireiVocabId = card1.glossary.kirei.vocabId;
  assert.ok(kireiVocabId);
  assert.equal(card1.glossary.kirei.key, "ja:綺麗:きれい:adj-na");
  assert.equal(aliases.length, 1);
  assert.equal(aliases[0].alias_text, "きれい");

  // Card 2 submits kana-only きれい with a new sense ("clean") at index 0
  const card2 = await syncGlossaryToRegistry(db, {
    visibility: "private",
    ownerId: OWNER_A,
    language: "ja",
    glossary: {
      kirei: {
        lemma: "きれい",
        reading: "きれい",
        pos: "adj-na",
        senses: [{ "zh-CN": "干净", en: "clean" }],
      },
    },
    transcript: [
      {
        speaker: "A",
        line: "部屋がきれいだ",
        terms: [],
        tokens: [{ text: "部屋が" }, { text: "きれいだ", ref: "kirei", formId: "na_da", senseIndex: 0 }],
      },
    ],
    data: {},
  });

  assert.deepEqual(card2.stats, { matched: 1, created: 0 });
  assert.equal(entries.length, 1);
  assert.equal(card2.glossary.kirei.vocabId, kireiVocabId);
  assert.equal(card2.glossary.kirei.lemma, "綺麗");
  assert.equal(card2.glossary.kirei.senses.length, 2);
  // Card 2's senseIndex 0 ("clean") was transparently remapped to index 1!
  assert.equal(card2.transcript[0].tokens?.[1].senseIndex, 1);

  // lookupVocabEntries finds 綺麗 via kana alias "きれい"
  const lookedUp = await lookupVocabEntries(
    db,
    { ownerId: OWNER_A, includePrivate: true, visibility: "private" },
    { language: "ja", candidates: [{ text: "きれい" }] },
  );
  assert.equal(lookedUp.results[0].matches.length, 1);
  assert.equal(lookedUp.results[0].matches[0].vocabId, kireiVocabId);
  assert.equal(lookedUp.results[0].matches[0].matchedBy, "alias");
});

test("ambiguous kana aliases (橋 vs 箸) are NOT blindly merged and lookup returns both", async () => {
  const { db, entries } = createMemoryVocabDb();

  await syncGlossaryToRegistry(db, {
    visibility: "private",
    ownerId: OWNER_A,
    language: "ja",
    glossary: {
      hashi_bridge: { lemma: "橋", reading: "はし", pos: "noun", senses: [{ en: "bridge" }] },
      hashi_chopsticks: { lemma: "箸", reading: "はし", pos: "noun", senses: [{ en: "chopsticks" }] },
    },
    transcript: [],
    data: {},
  });
  assert.equal(entries.length, 2);

  // Submitting bare kana はし without vocabId must NOT falsely merge into 橋 or 箸
  const bare = await syncGlossaryToRegistry(db, {
    visibility: "private",
    ownerId: OWNER_A,
    language: "ja",
    glossary: {
      hashi: { lemma: "はし", reading: "はし", pos: "noun", senses: [{ en: "edge" }] },
    },
    transcript: [],
    data: {},
  });
  assert.equal(bare.stats.created, 1);
  assert.equal(entries.length, 3);

  const lookedUp = await lookupVocabEntries(
    db,
    { ownerId: OWNER_A, includePrivate: true },
    { language: "ja", candidates: [{ text: "はし", pos: "noun" }] },
  );
  assert.equal(lookedUp.results[0].matches.length, 3);
  assert.equal(lookedUp.results[0].matches[0].lemma, "はし");
  assert.equal(lookedUp.results[0].matches[0].matchedBy, "lemma");
});

test("private card referencing public vocabId reuses without mutating public, and shadows if adding custom sense", async () => {
  const { db, entries } = createMemoryVocabDb();

  const pub = await syncGlossaryToRegistry(db, {
    visibility: "public",
    ownerId: null,
    language: "ja",
    glossary: {
      yuki: { lemma: "雪", reading: "ゆき", pos: "noun", senses: [{ en: "snow" }] },
    },
    transcript: [],
    data: {},
  });
  const pubId = pub.glossary.yuki.vocabId!;

  // Private card with matching sense reuses public vocabId directly
  const privReuse = await syncGlossaryToRegistry(db, {
    visibility: "private",
    ownerId: OWNER_A,
    language: "ja",
    glossary: {
      yuki: { lemma: "雪", reading: "ゆき", pos: "noun", vocabId: pubId, senses: [{ en: "snow" }] },
    },
    transcript: [],
    data: {},
  });
  assert.equal(privReuse.glossary.yuki.vocabId, pubId);
  assert.equal(entries.length, 1);

  // Private card adding a custom sense creates a private shadow without touching public entry
  const privShadow = await syncGlossaryToRegistry(db, {
    visibility: "private",
    ownerId: OWNER_A,
    language: "ja",
    glossary: {
      yuki: {
        lemma: "雪",
        reading: "ゆき",
        pos: "noun",
        vocabId: pubId,
        senses: [{ en: "snow" }, { en: "powder snow (skiing)" }],
      },
    },
    transcript: [],
    data: {},
  });
  assert.notEqual(privShadow.glossary.yuki.vocabId, pubId);
  assert.equal(entries.length, 2);
  assert.equal((entries[0].senses as unknown[]).length, 1);
  assert.equal((entries[1].senses as unknown[]).length, 2);

  // Public card cannot reference a private vocabId
  await assert.rejects(
    () =>
      syncGlossaryToRegistry(db, {
        visibility: "public",
        ownerId: null,
        language: "ja",
        glossary: {
          yuki: {
            lemma: "雪",
            reading: "ゆき",
            pos: "noun",
            vocabId: privShadow.glossary.yuki.vocabId,
            senses: [{ en: "snow" }],
          },
        },
        transcript: [],
        data: {},
      }),
    (err: unknown) => err instanceof VocabSyncError && err.code === "INVALID_VOCAB_ID",
  );
});
