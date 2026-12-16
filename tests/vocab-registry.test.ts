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
  let queryCount = 0;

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
      queryCount += 1;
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
      if (sql.startsWith("SELECT a.alias_text, v.id") && sql.includes("WHERE a.language = $1")) {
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

      // findVocabByIds (batched)
      if (sql.includes("WHERE id = ANY($1::uuid[])")) {
        const idSet = new Set(params[0] as string[]);
        const owner = (params[1] as string | null) ?? null;
        return entries.filter(
          (row) =>
            idSet.has(row.id) &&
            ((row.visibility === "public" && row.owner_id === null) ||
              (row.visibility === "private" && row.owner_id === owner)),
        );
      }

      // findVocabByLemmas (batched)
      if (sql.includes("AND lemma = ANY($4::text[])")) {
        const [vis, owner, lang, lemmas] = params;
        const lemmaSet = new Set(lemmas as string[]);
        return entries.filter(
          (row) =>
            row.visibility === vis &&
            row.owner_id === (owner ?? null) &&
            row.language === lang &&
            lemmaSet.has(row.lemma),
        );
      }

      // findAliasMatchesBatch (batched)
      if (sql.includes("FROM vocab_aliases a JOIN vocab_entries v") && sql.includes("AND a.alias_text = ANY($4::text[])")) {
        const [vis, owner, lang, aliasTexts] = params;
        const textSet = new Set(aliasTexts as string[]);
        const out: Record<string, unknown>[] = [];
        for (const alias of aliases) {
          if (
            alias.visibility !== vis ||
            alias.owner_id !== (owner ?? null) ||
            alias.language !== lang ||
            !textSet.has(alias.alias_text)
          ) {
            continue;
          }
          const entry = entries.find((item) => item.id === alias.vocab_id);
          if (!entry) continue;
          out.push({ ...entry, alias_text: alias.alias_text });
        }
        return out;
      }

      // insertVocabRowsBatch (multi-row)
      if (sql.startsWith("INSERT INTO vocab_entries")) {
        const stride = 11;
        const returned: Record<string, unknown>[] = [];
        for (let i = 0; i < params.length; i += stride) {
          const [vis, owner, lang, lemma, reading, pos, homonymId, canonicalKey, sensesJson, formsJson, externalRef] =
            params.slice(i, i + stride);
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
            returned.push({ ...existing, existed_before: true });
            continue;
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
          returned.push({ ...created, existed_before: false });
        }
        return returned;
      }

      // updateVocabRowsBatch (multi-row)
      if (sql.startsWith("UPDATE vocab_entries AS v")) {
        const stride = 4;
        for (let i = 0; i < params.length; i += stride) {
          const [id, sensesJson, formsJson, externalRef] = params.slice(i, i + stride);
          const row = entries.find((item) => item.id === id);
          if (row) {
            row.senses = JSON.parse(String(sensesJson));
            row.forms = formsJson ? JSON.parse(String(formsJson)) : null;
            row.external_ref = (externalRef as string | null) ?? null;
          }
        }
        return [];
      }

      // insertVocabAliasesBatch (multi-row)
      if (sql.startsWith("INSERT INTO vocab_aliases")) {
        const stride = 6;
        for (let i = 0; i < params.length; i += stride) {
          const [vocabId, vis, owner, lang, aliasText, aliasKind] = params.slice(i, i + stride);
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
        }
        return [];
      }

      throw new Error(`Unhandled SQL in memory VocabDb: ${sql}`);
    },
  };

  return {
    db,
    entries,
    aliases,
    getQueryCount: () => queryCount,
    resetQueryCount: () => {
      queryCount = 0;
    },
  };
}

function cloneRows<T>(rows: T[]): T[] {
  return JSON.parse(JSON.stringify(rows)) as T[];
}

async function assertVocabConflict(run: () => Promise<unknown>): Promise<VocabSyncError> {
  try {
    await run();
  } catch (error) {
    assert.ok(error instanceof VocabSyncError);
    assert.equal(error.status, 409);
    assert.equal(error.code, "VOCAB_CONFLICT");
    const details = error.details as { conflicts?: unknown[] };
    assert.ok(Array.isArray(details.conflicts) && details.conflicts.length > 0);
    return error;
  }
  assert.fail("expected VOCAB_CONFLICT");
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

test("syncGlossaryToRegistry auto-aligns kana alias, blocks silent sense appends, and powers lookupVocabEntries", async () => {
  const { db, entries, aliases, getQueryCount, resetQueryCount } = createMemoryVocabDb();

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

  const beforeConflict = cloneRows(entries);
  const aliasesBeforeConflict = cloneRows(aliases);
  resetQueryCount();
  const blocked = await assertVocabConflict(() =>
    syncGlossaryToRegistry(db, {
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
      transcript: [],
      data: {},
    }),
  );
  const blockedConflicts = (blocked.details as { conflicts: Array<Record<string, unknown>> }).conflicts;
  assert.equal(blockedConflicts.length, 1);
  assert.equal(blockedConflicts[0].reason, "SENSE_CONFLICT");
  assert.equal(blockedConflicts[0].ref, "kirei");
  assert.match(String(blockedConflicts[0].hint), /allowNewSense/);
  assert.deepEqual(entries, beforeConflict);
  assert.deepEqual(aliases, aliasesBeforeConflict);
  assert.ok(getQueryCount() <= 3, `expected <= 3 read queries on conflict, got ${getQueryCount()}`);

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
        allowNewSense: true,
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
  assert.equal(card2.glossary.kirei.allowNewSense, undefined);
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

test("ambiguous kana aliases (橋 vs 箸) conflict unless homonymId disambiguates them", async () => {
  const { db, entries, getQueryCount, resetQueryCount } = createMemoryVocabDb();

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

  const beforeConflict = cloneRows(entries);
  resetQueryCount();
  const blocked = await assertVocabConflict(() =>
    syncGlossaryToRegistry(db, {
      visibility: "private",
      ownerId: OWNER_A,
      language: "ja",
      glossary: {
        hashi: { lemma: "はし", reading: "はし", pos: "noun", senses: [{ en: "edge" }] },
      },
      transcript: [],
      data: {},
    }),
  );
  const blockedConflicts = (blocked.details as { conflicts: Array<Record<string, unknown>> }).conflicts;
  assert.equal(blockedConflicts[0].reason, "AMBIGUOUS_ALIAS");
  const candidates = blockedConflicts[0].candidates as Array<{ lemma: string }>;
  assert.deepEqual(candidates.map((candidate) => candidate.lemma).sort(), ["橋", "箸"].sort());
  assert.match(String(blockedConflicts[0].hint), /homonymId/);
  assert.deepEqual(entries, beforeConflict);
  assert.ok(getQueryCount() <= 3, `expected <= 3 read queries on conflict, got ${getQueryCount()}`);

  const bare = await syncGlossaryToRegistry(db, {
    visibility: "private",
    ownerId: OWNER_A,
    language: "ja",
    glossary: {
      hashi: { lemma: "はし", reading: "はし", pos: "noun", homonymId: 1, senses: [{ en: "edge" }] },
    },
    transcript: [],
    data: {},
  });
  assert.equal(bare.stats.created, 1);
  assert.equal(bare.glossary.hashi.homonymId, 1);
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

  const beforeShadow = cloneRows(entries);
  const blockedShadow = await assertVocabConflict(() =>
    syncGlossaryToRegistry(db, {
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
    }),
  );
  assert.equal(
    (blockedShadow.details as { conflicts: Array<{ reason: string }> }).conflicts[0].reason,
    "SENSE_CONFLICT",
  );
  assert.deepEqual(entries, beforeShadow);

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
        allowNewSense: true,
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

test("syncGlossaryToRegistry batches an 82-entry glossary into O(1) SQL queries", async () => {
  const { db, entries, getQueryCount, resetQueryCount } = createMemoryVocabDb();

  const glossary: Record<string, {
    lemma: string;
    reading: string;
    pos: "noun";
    allowNewSense?: boolean;
    senses: { en: string; "zh-CN": string }[];
  }> = {};
  for (let i = 0; i < 82; i += 1) {
    glossary[`w${i}`] = {
      lemma: `語${i}`,
      reading: `ご${i}`,
      pos: "noun",
      senses: [{ en: `word ${i}`, "zh-CN": `词${i}` }],
    };
  }

  // First sync: 82 new entries
  resetQueryCount();
  const first = await syncGlossaryToRegistry(db, {
    visibility: "private",
    ownerId: OWNER_A,
    language: "ja",
    glossary,
    transcript: [],
    data: {},
  });
  assert.equal(first.stats.created, 82);
  assert.equal(entries.length, 82);
  assert.ok(getQueryCount() <= 6, `expected <= 6 queries for 82 inserts, got ${getQueryCount()}`);

  // Second sync: appending a sense to every entry conflicts in one response and writes nothing.
  const enriched: typeof glossary = {};
  for (let i = 0; i < 82; i += 1) {
    enriched[`w${i}`] = {
      ...glossary[`w${i}`],
      senses: [...glossary[`w${i}`].senses, { en: `alt ${i}`, "zh-CN": `义项${i}` }],
    };
  }
  const sensesBefore = entries.map((row) => cloneRows(row.senses as unknown[]));
  resetQueryCount();
  const blocked = await assertVocabConflict(() =>
    syncGlossaryToRegistry(db, {
      visibility: "private",
      ownerId: OWNER_A,
      language: "ja",
      glossary: enriched,
      transcript: [],
      data: {},
    }),
  );
  assert.equal((blocked.details as { conflicts: unknown[] }).conflicts.length, 82);
  assert.ok(getQueryCount() <= 3, `expected <= 3 read queries for 82 conflicts, got ${getQueryCount()}`);
  assert.deepEqual(
    entries.map((row) => row.senses),
    sensesBefore,
  );

  for (const entry of Object.values(enriched)) entry.allowNewSense = true;
  resetQueryCount();
  const second = await syncGlossaryToRegistry(db, {
    visibility: "private",
    ownerId: OWNER_A,
    language: "ja",
    glossary: enriched,
    transcript: [],
    data: {},
  });
  assert.equal(second.stats.matched, 82);
  assert.equal(second.stats.created, 0);
  assert.ok(getQueryCount() <= 6, `expected <= 6 queries for 82 updates, got ${getQueryCount()}`);
  assert.equal((entries[0].senses as unknown[]).length, 2);
});

test("IDENTITY_CONFLICT blocks a different pos or a drifted reading without writing", async () => {
  const { db, entries, getQueryCount, resetQueryCount } = createMemoryVocabDb();
  await syncGlossaryToRegistry(db, {
    visibility: "private",
    ownerId: OWNER_A,
    language: "ja",
    glossary: {
      taberu: { lemma: "食べる", reading: "たべる", pos: "v1", senses: [{ en: "to eat" }] },
    },
    transcript: [],
    data: {},
  });
  const before = cloneRows(entries);

  resetQueryCount();
  const wrongPos = await assertVocabConflict(() =>
    syncGlossaryToRegistry(db, {
      visibility: "private",
      ownerId: OWNER_A,
      language: "ja",
      glossary: {
        taberu: { lemma: "食べる", reading: "たべる", pos: "verb", senses: [{ en: "to eat" }] },
      },
      transcript: [],
      data: {},
    }),
  );
  const wrongPosConflict = (wrongPos.details as { conflicts: Array<Record<string, unknown>> }).conflicts[0];
  assert.equal(wrongPosConflict.reason, "IDENTITY_CONFLICT");
  assert.equal(wrongPosConflict.ref, "taberu");
  const wrongPosCandidates = wrongPosConflict.candidates as Array<{ pos: string; vocabId: string }>;
  assert.equal(wrongPosCandidates[0].pos, "v1");
  assert.equal(wrongPosCandidates[0].vocabId, entries[0].id);
  assert.match(String(wrongPosConflict.hint), /homonymId/);
  assert.deepEqual(entries, before);
  assert.ok(getQueryCount() <= 3, `expected <= 3 read queries, got ${getQueryCount()}`);

  resetQueryCount();
  const driftedReading = await assertVocabConflict(() =>
    syncGlossaryToRegistry(db, {
      visibility: "private",
      ownerId: OWNER_A,
      language: "ja",
      glossary: {
        taberu: { lemma: "食べる", reading: "たべ", pos: "v1", senses: [{ en: "to eat" }] },
      },
      transcript: [],
      data: {},
    }),
  );
  assert.equal(
    (driftedReading.details as { conflicts: Array<{ reason: string }> }).conflicts[0].reason,
    "IDENTITY_CONFLICT",
  );
  assert.deepEqual(entries, before);
  assert.ok(getQueryCount() <= 3, `expected <= 3 read queries, got ${getQueryCount()}`);

  const missingReading = await assertVocabConflict(() =>
    syncGlossaryToRegistry(db, {
      visibility: "private",
      ownerId: OWNER_A,
      language: "ja",
      glossary: {
        taberu: { lemma: "食べる", pos: "v1", senses: [{ en: "to eat" }] },
      },
      transcript: [],
      data: {},
    }),
  );
  assert.equal(
    (missingReading.details as { conflicts: Array<{ reason: string }> }).conflicts[0].reason,
    "IDENTITY_CONFLICT",
  );
  assert.deepEqual(entries, before);
});

test("SENSE_CONFLICT blocks wording drift, allows locale enrichment, and appends with allowNewSense", async () => {
  const { db, entries, getQueryCount, resetQueryCount } = createMemoryVocabDb();
  await syncGlossaryToRegistry(db, {
    visibility: "private",
    ownerId: OWNER_A,
    language: "ja",
    glossary: {
      yuki: { lemma: "雪", reading: "ゆき", pos: "noun", senses: [{ en: "snow" }] },
    },
    transcript: [],
    data: {},
  });

  const beforeDrift = cloneRows(entries);
  resetQueryCount();
  const drift = await assertVocabConflict(() =>
    syncGlossaryToRegistry(db, {
      visibility: "private",
      ownerId: OWNER_A,
      language: "ja",
      glossary: {
        yuki: { lemma: "雪", reading: "ゆき", pos: "noun", senses: [{ en: "powder" }] },
      },
      transcript: [],
      data: {},
    }),
  );
  const driftConflict = (drift.details as { conflicts: Array<Record<string, unknown>> }).conflicts[0];
  assert.equal(driftConflict.reason, "SENSE_CONFLICT");
  const unmatched = driftConflict.unmatchedSenses as Array<{ index: number; sense: { en: string } }>;
  assert.equal(unmatched[0].index, 0);
  assert.equal(unmatched[0].sense.en, "powder");
  const existing = driftConflict.existing as { senses: Array<{ index: number; sense: { en: string } }> };
  assert.deepEqual(existing.senses, [{ index: 0, sense: { en: "snow" } }]);
  assert.deepEqual(entries, beforeDrift);
  assert.ok(getQueryCount() <= 3, `expected <= 3 read queries, got ${getQueryCount()}`);

  const enriched = await syncGlossaryToRegistry(db, {
    visibility: "private",
    ownerId: OWNER_A,
    language: "ja",
    glossary: {
      yuki: { lemma: "雪", reading: "ゆき", pos: "noun", senses: [{ en: "snow", "zh-CN": "雪" }] },
    },
    transcript: [],
    data: {},
  });
  assert.equal(entries.length, 1);
  assert.equal(enriched.glossary.yuki.senses.length, 1);
  assert.deepEqual(enriched.glossary.yuki.senses[0], { en: "snow", "zh-CN": "雪" });
  assert.equal(enriched.glossary.yuki.allowNewSense, undefined);

  const beforeAppend = cloneRows(entries);
  const blockedAppend = await assertVocabConflict(() =>
    syncGlossaryToRegistry(db, {
      visibility: "private",
      ownerId: OWNER_A,
      language: "ja",
      glossary: {
        yuki: { lemma: "雪", reading: "ゆき", pos: "noun", senses: [{ en: "snowfall" }] },
      },
      transcript: [],
      data: {},
    }),
  );
  assert.equal(
    (blockedAppend.details as { conflicts: Array<{ reason: string }> }).conflicts[0].reason,
    "SENSE_CONFLICT",
  );
  assert.deepEqual(entries, beforeAppend);

  const appended = await syncGlossaryToRegistry(db, {
    visibility: "private",
    ownerId: OWNER_A,
    language: "ja",
    glossary: {
      yuki: {
        lemma: "雪",
        reading: "ゆき",
        pos: "noun",
        allowNewSense: true,
        senses: [{ en: "snowfall" }],
      },
    },
    transcript: [],
    data: {},
  });
  assert.equal(appended.glossary.yuki.senses.length, 2);
  assert.equal(appended.glossary.yuki.allowNewSense, undefined);
  assert.equal(entries.length, 1);
});

test("one upsert reports every vocab conflict together and writes nothing", async () => {
  const { db, entries, aliases, getQueryCount, resetQueryCount } = createMemoryVocabDb();
  const seeded = await syncGlossaryToRegistry(db, {
    visibility: "private",
    ownerId: OWNER_A,
    language: "ja",
    glossary: {
      taberu: { lemma: "食べる", reading: "たべる", pos: "v1", senses: [{ en: "to eat" }] },
      hashi_bridge: { lemma: "橋", reading: "はし", pos: "noun", senses: [{ en: "bridge" }] },
      hashi_chopsticks: { lemma: "箸", reading: "はし", pos: "noun", senses: [{ en: "chopsticks" }] },
      yuki: { lemma: "雪", reading: "ゆき", pos: "noun", senses: [{ en: "snow" }] },
    },
    transcript: [],
    data: {},
  });
  const yukiId = seeded.glossary.yuki.vocabId!;
  const before = cloneRows(entries);
  const aliasesBefore = cloneRows(aliases);

  resetQueryCount();
  const blocked = await assertVocabConflict(() =>
    syncGlossaryToRegistry(db, {
      visibility: "private",
      ownerId: OWNER_A,
      language: "ja",
      glossary: {
        taberu: { lemma: "食べる", reading: "たべる", pos: "verb", senses: [{ en: "to eat" }] },
        hashi: { lemma: "はし", reading: "はし", pos: "noun", senses: [{ en: "edge" }] },
        yuki: { lemma: "雪", reading: "ゆき", pos: "noun", vocabId: yukiId, senses: [{ en: "powder" }] },
        neko: { lemma: "猫", reading: "ねこ", pos: "noun", senses: [{ en: "cat" }] },
      },
      transcript: [],
      data: {},
    }),
  );
  const conflicts = (blocked.details as { conflicts: Array<{ ref: string; reason: string }> }).conflicts;
  assert.deepEqual(
    conflicts.map((conflict) => `${conflict.ref}:${conflict.reason}`).sort(),
    ["hashi:AMBIGUOUS_ALIAS", "taberu:IDENTITY_CONFLICT", "yuki:SENSE_CONFLICT"],
  );
  assert.equal(entries.length, before.length);
  assert.deepEqual(entries, before);
  assert.deepEqual(aliases, aliasesBefore);
  assert.equal(entries.some((row) => row.lemma === "猫"), false);
  assert.ok(getQueryCount() <= 3, `expected <= 3 read queries, got ${getQueryCount()}`);
});

test("omitted senses reuse canonical vocabId senses and reject an out-of-range senseIndex", async () => {
  const { db, entries } = createMemoryVocabDb();
  const created = await syncGlossaryToRegistry(db, {
    visibility: "private",
    ownerId: OWNER_A,
    language: "ja",
    glossary: {
      yuki: {
        lemma: "雪",
        reading: "ゆき",
        pos: "noun",
        senses: [{ en: "snow" }, { en: "snowfall" }],
      },
    },
    transcript: [],
    data: {},
  });
  const vocabId = created.glossary.yuki.vocabId!;

  const reused = await syncGlossaryToRegistry(db, {
    visibility: "private",
    ownerId: OWNER_A,
    language: "ja",
    glossary: {
      yuki: { lemma: "雪", pos: "noun", vocabId, senses: [] },
    },
    transcript: [
      {
        speaker: "A",
        line: "雪",
        terms: [],
        tokens: [{ text: "雪", ref: "yuki", senseIndex: 1 }],
      },
    ],
    data: {},
  });
  assert.equal(reused.stats.created, 0);
  assert.equal(reused.glossary.yuki.vocabId, vocabId);
  assert.equal(reused.glossary.yuki.lemma, "雪");
  assert.equal(reused.glossary.yuki.reading, "ゆき");
  assert.deepEqual(reused.glossary.yuki.senses, [{ en: "snow" }, { en: "snowfall" }]);
  assert.equal(reused.glossary.yuki.allowNewSense, undefined);
  assert.equal(reused.transcript[0].tokens?.[0].senseIndex, 1);
  assert.equal(entries.length, 1);

  const beforeMiss = cloneRows(entries);
  await assert.rejects(
    () =>
      syncGlossaryToRegistry(db, {
        visibility: "private",
        ownerId: OWNER_A,
        language: "ja",
        glossary: {
          yuki: { lemma: "雪", pos: "noun", vocabId, senses: [] },
        },
        transcript: [
          {
            speaker: "A",
            line: "雪",
            terms: [],
            tokens: [{ text: "雪", ref: "yuki", senseIndex: 2 }],
          },
        ],
        data: {},
      }),
    (error: unknown) =>
      error instanceof VocabSyncError &&
      error.status === 400 &&
      error.code === "INVALID_TEMPLATE_DATA" &&
      error.message.includes("transcript.0.tokens.0.senseIndex"),
  );
  assert.deepEqual(entries, beforeMiss);

  const pub = await syncGlossaryToRegistry(db, {
    visibility: "public",
    ownerId: null,
    language: "ja",
    glossary: {
      hana: {
        lemma: "花",
        reading: "はな",
        pos: "noun",
        senses: [{ en: "flower" }, { en: "blossom" }],
      },
    },
    transcript: [],
    data: {},
  });
  const pubId = pub.glossary.hana.vocabId!;
  const privateReuse = await syncGlossaryToRegistry(db, {
    visibility: "private",
    ownerId: OWNER_A,
    language: "ja",
    glossary: {
      hana: { lemma: "花", pos: "noun", vocabId: pubId, senses: [] },
    },
    transcript: [
      {
        speaker: "A",
        line: "花",
        terms: [],
        tokens: [{ text: "花", ref: "hana", senseIndex: 1 }],
      },
    ],
    data: {},
  });
  assert.equal(privateReuse.glossary.hana.vocabId, pubId);
  assert.deepEqual(privateReuse.glossary.hana.senses, [{ en: "flower" }, { en: "blossom" }]);
  assert.equal(entries.filter((row) => row.lemma === "花").length, 1);

  const beforeBlock = cloneRows(entries);
  await assert.rejects(
    () =>
      syncGlossaryToRegistry(db, {
        visibility: "private",
        ownerId: OWNER_A,
        language: "ja",
        glossary: {
          hana: { lemma: "花", pos: "noun", vocabId: pubId, senses: [] },
        },
        transcript: [],
        data: {
          presentation: {
            blocks: [{ tokens: [{ text: "花", ref: "hana", senseIndex: 4 }] }],
          },
        },
      }),
    (error: unknown) =>
      error instanceof VocabSyncError &&
      error.status === 400 &&
      error.code === "INVALID_TEMPLATE_DATA" &&
      error.message.includes("data.presentation.blocks.0.tokens.0.senseIndex"),
  );
  assert.deepEqual(entries, beforeBlock);
});
