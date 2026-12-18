import type { TranscriptLine } from "./feed-types";
import {
  allowedFormIdsForPos,
  deriveVocabKey,
  glossarySpellingsRequired,
  mergeFormOverrides,
  mergeVocabSenses,
  normalizeHomonymId,
  normalizeLanguageCode,
  parseFormOverrides,
  parseSenseSpellings,
  patchGlossarySpellings,
  patchGlossaryVocab,
  remapTokensSenseIndex,
  replaceSenseGloss,
  replaceSenseSpellings,
  senseSpellings,
  type FormOverride,
  type GlossaryEntry,
  type GlossaryMap,
  type GlossarySense,
  type PosCode,
  type TextToken,
} from "./word-lookup";

export type VocabDb = {
  query: (text: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;
};

export type VocabVisibility = "public" | "private";

export type VocabLookupCandidate = {
  text: string;
  reading?: string;
  pos?: PosCode;
};

export type VocabLookupMatch = {
  vocabId: string;
  visibility: VocabVisibility;
  key: string;
  lemma: string;
  reading?: string;
  pos: PosCode;
  homonymId: number;
  senses: GlossarySense[];
  spellingsRequired: boolean;
  forms?: FormOverride[];
  externalRef?: string;
  matchedBy: "lemma" | "alias" | "reading";
};

export type VocabLookupResult = {
  query: VocabLookupCandidate;
  matches: VocabLookupMatch[];
};

export class VocabSyncError extends Error {
  code: string;
  status: number;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type VocabEntryRow = {
  id: string;
  visibility: VocabVisibility;
  ownerId: string | null;
  language: string;
  lemma: string;
  reading: string;
  pos: PosCode;
  homonymId: number;
  canonicalKey: string;
  senses: GlossarySense[];
  forms?: FormOverride[];
  externalRef?: string;
};

const MATCH_PRIORITY: Record<VocabLookupMatch["matchedBy"], number> = {
  lemma: 0,
  alias: 1,
  reading: 2,
};

export async function lookupVocabEntries(
  db: VocabDb,
  scope: {
    ownerId: string | null;
    includePrivate: boolean;
    visibility?: VocabVisibility;
  },
  input: {
    language: string;
    candidates: VocabLookupCandidate[];
  },
): Promise<{ language: string; results: VocabLookupResult[] }> {
  const language = normalizeLanguageCode(input.language);
  const searchPrivate =
    scope.visibility === "public"
      ? false
      : scope.includePrivate && scope.ownerId !== null;
  const preferPrivate = searchPrivate;

  const uniqueTexts = new Set<string>();
  for (const candidate of input.candidates) {
    uniqueTexts.add(candidate.text.trim());
    if (candidate.reading) uniqueTexts.add(candidate.reading.trim());
  }
  const textArray = [...uniqueTexts].filter((value) => value !== "");
  if (textArray.length === 0) {
    return {
      language,
      results: input.candidates.map((candidate) => ({ query: candidate, matches: [] })),
    };
  }

  const scopeClause = searchPrivate
    ? "((v.visibility = 'public' AND v.owner_id IS NULL) OR (v.visibility = 'private' AND v.owner_id = $3::uuid))"
    : "(v.visibility = 'public' AND v.owner_id IS NULL)";
  const params = searchPrivate ? [language, textArray, scope.ownerId] : [language, textArray];

  const directRows = await db.query(
    `SELECT v.id, v.visibility, v.owner_id, v.language, v.lemma, v.reading, v.pos,
            v.homonym_id, v.canonical_key, v.senses, v.forms, v.external_ref
       FROM vocab_entries v
      WHERE v.language = $1
        AND ${scopeClause}
        AND (v.lemma = ANY($2::text[]) OR v.reading = ANY($2::text[]))`,
    params,
  );

  const aliasRows = await db.query(
    `SELECT a.alias_text, v.id, v.visibility, v.owner_id, v.language, v.lemma, v.reading, v.pos,
            v.homonym_id, v.canonical_key, v.senses, v.forms, v.external_ref
       FROM vocab_aliases a
       JOIN vocab_entries v ON v.id = a.vocab_id
      WHERE a.language = $1
        AND ${scopeClause}
        AND a.alias_text = ANY($2::text[])`,
    params,
  );

  const byLemma = new Map<string, VocabEntryRow[]>();
  const byReading = new Map<string, VocabEntryRow[]>();
  for (const raw of directRows) {
    const parsed = parseVocabRow(raw);
    if (!parsed) continue;
    pushMultiMap(byLemma, parsed.lemma, parsed);
    if (parsed.reading !== "") pushMultiMap(byReading, parsed.reading, parsed);
  }

  const byAlias = new Map<string, VocabEntryRow[]>();
  for (const raw of aliasRows) {
    const parsed = parseVocabRow(raw);
    const aliasText = typeof raw.alias_text === "string" ? raw.alias_text : "";
    if (!parsed || aliasText === "") continue;
    pushMultiMap(byAlias, aliasText, parsed);
  }

  const results: VocabLookupResult[] = input.candidates.map((candidate) => {
    const text = candidate.text.trim();
    const readingFilter = candidate.reading?.trim() || undefined;
    const posFilter = candidate.pos;
    const deduped = new Map<string, { row: VocabEntryRow; matchedBy: VocabLookupMatch["matchedBy"] }>();

    const record = (list: VocabEntryRow[] | undefined, matchedBy: VocabLookupMatch["matchedBy"]) => {
      if (!list) return;
      for (const row of list) {
        if (posFilter && row.pos !== posFilter) continue;
        if (readingFilter && row.reading !== readingFilter && row.lemma !== readingFilter) continue;
        const existing = deduped.get(row.id);
        if (!existing || MATCH_PRIORITY[matchedBy] < MATCH_PRIORITY[existing.matchedBy]) {
          deduped.set(row.id, { row, matchedBy });
        }
      }
    };

    record(byLemma.get(text), "lemma");
    record(byAlias.get(text), "alias");
    record(byReading.get(text), "reading");
    if (readingFilter && readingFilter !== text) {
      record(byReading.get(readingFilter), "reading");
      record(byAlias.get(readingFilter), "alias");
    }

    const matches = [...deduped.values()]
      .sort((a, b) => compareLookupMatches(a, b, text, readingFilter, preferPrivate))
      .map(({ row, matchedBy }) => toLookupMatch(row, matchedBy));

    return { query: candidate, matches };
  });

  return { language, results };
}

type NaturalKeyParts = {
  lemma: string;
  reading: string;
  pos: PosCode;
  homonymId: number;
};

type AliasToEnsure = {
  vocabId: string;
  visibility: VocabVisibility;
  ownerId: string | null;
  language: string;
  text: string;
  kind: "kana" | "orthography";
};

function naturalKeyString(parts: NaturalKeyParts): string {
  return `${parts.lemma}\0${parts.reading}\0${parts.pos}\0${parts.homonymId}`;
}

function collectEntryAliases(row: VocabEntryRow, incomingLemma: string, out: Map<string, AliasToEnsure>): void {
  if (row.reading !== "" && row.reading !== row.lemma) {
    out.set(`${row.id}\0${row.reading}`, {
      vocabId: row.id,
      visibility: row.visibility,
      ownerId: row.ownerId,
      language: row.language,
      text: row.reading,
      kind: "kana",
    });
  }
  const trimmedIncoming = incomingLemma.trim();
  if (trimmedIncoming !== "" && trimmedIncoming !== row.lemma && trimmedIncoming !== row.reading) {
    out.set(`${row.id}\0${trimmedIncoming}`, {
      vocabId: row.id,
      visibility: row.visibility,
      ownerId: row.ownerId,
      language: row.language,
      text: trimmedIncoming,
      kind: "orthography",
    });
  }
}

export async function syncGlossaryToRegistry(
  db: VocabDb,
  params: {
    visibility: VocabVisibility;
    ownerId: string | null;
    language: string | undefined;
    glossary: GlossaryMap;
    transcript: TranscriptLine[];
    data: Record<string, unknown>;
  },
): Promise<{
  glossary: GlossaryMap;
  transcript: TranscriptLine[];
  data: Record<string, unknown>;
  stats: { matched: number; created: number };
}> {
  const language = normalizeLanguageCode(params.language);
  const { visibility, ownerId } = params;
  const glossaryEntries = Object.entries(params.glossary);

  if (glossaryEntries.length === 0) {
    return {
      glossary: {},
      transcript: params.transcript,
      data: params.data,
      stats: { matched: 0, created: 0 },
    };
  }

  type ItemState = {
    ref: string;
    entry: GlossaryEntry;
    lemma: string;
    reading: string;
    homonymId: number;
    targetKey: NaturalKeyParts;
    shadowPublic: VocabEntryRow | null;
    resolved: VocabEntryRow | null;
    directReuse: boolean;
    wasCreated: boolean;
    aligned?: GlossaryEntry;
    senseMap?: number[];
  };

  const items: ItemState[] = glossaryEntries.map(([ref, entry]) => {
    const lemma = entry.lemma.trim();
    const reading = (entry.reading ?? "").trim();
    const homonymId = normalizeHomonymId(entry.homonymId);
    return {
      ref,
      entry,
      lemma,
      reading,
      homonymId,
      targetKey: { lemma, reading, pos: entry.pos, homonymId },
      shadowPublic: null,
      resolved: null,
      directReuse: false,
      wasCreated: false,
    };
  });

  // 1. Bulk-load all explicitly referenced vocabIds in one query.
  const requestedIds = [
    ...new Set(
      items
        .map((item) => item.entry.vocabId)
        .filter((id): id is string => typeof id === "string" && id !== ""),
    ),
  ];
  const byIdMap = await findVocabByIds(db, requestedIds, ownerId);

  for (const item of items) {
    const vocabId = item.entry.vocabId;
    if (!vocabId) continue;
    const byId = byIdMap.get(vocabId);
    if (!byId) {
      throw new VocabSyncError(
        400,
        "INVALID_VOCAB_ID",
        `glossary.${item.ref}.vocabId "${vocabId}" does not exist or is not accessible`,
        { ref: item.ref, vocabId },
      );
    }
    if (byId.language !== language || byId.pos !== item.entry.pos) {
      throw new VocabSyncError(
        400,
        "INVALID_VOCAB_ID",
        `glossary.${item.ref}.vocabId "${vocabId}" does not match language "${language}" and pos "${item.entry.pos}"`,
        { ref: item.ref, vocabId, expectedLanguage: byId.language, expectedPos: byId.pos },
      );
    }
    const isSameScope = byId.visibility === visibility && byId.ownerId === ownerId;
    if (isSameScope) {
      item.resolved = byId;
      continue;
    }
    if (visibility === "private" && byId.visibility === "public") {
      const merged = mergeVocabSenses(byId.senses, item.entry.senses);
      const mergedForms = mergeFormOverrides(byId.forms, item.entry.forms);
      if (!merged.changed && !mergedForms.changed) {
        item.resolved = byId;
        item.directReuse = true;
        item.aligned = buildAlignedEntry(byId, byId.senses, byId.forms, byId.externalRef);
        item.senseMap = merged.indexMap;
        continue;
      }
      // Private card extends a public vocab entry; shadow under private scope.
      item.shadowPublic = byId;
      item.targetKey = {
        lemma: byId.lemma,
        reading: byId.reading,
        pos: byId.pos,
        homonymId: byId.homonymId,
      };
      continue;
    }
    throw new VocabSyncError(
      403,
      "FORBIDDEN_SCOPE",
      `glossary.${item.ref}.vocabId "${vocabId}" belongs to a private scope and cannot be referenced by a public card`,
      { ref: item.ref, vocabId },
    );
  }

  // 2. Bulk-load existing rows in target scope by natural key (lemma = ANY(...)).
  const naturalLookupLemmas = [
    ...new Set(items.filter((item) => !item.resolved).map((item) => item.targetKey.lemma)),
  ];
  const byNaturalKey = await findVocabByLemmas(db, visibility, ownerId, language, naturalLookupLemmas);
  for (const item of items) {
    if (item.resolved) continue;
    const hit = byNaturalKey.get(naturalKeyString(item.targetKey));
    if (hit) item.resolved = hit;
  }

  // 3. Bulk-load alias matches for remaining homonymId === 0 non-shadow entries.
  const aliasCandidates = items.filter(
    (item) => !item.resolved && !item.shadowPublic && item.homonymId === 0,
  );
  if (aliasCandidates.length > 0) {
    const aliasTexts = [...new Set(aliasCandidates.map((item) => item.lemma))];
    const aliasMap = await findAliasMatchesBatch(db, visibility, ownerId, language, aliasTexts);
    for (const item of aliasCandidates) {
      const candidates = aliasMap.get(item.lemma) ?? [];
      const matchingById = new Map<string, VocabEntryRow>();
      for (const row of candidates) {
        if (row.pos !== item.entry.pos) continue;
        if (item.reading !== "" && row.reading !== "" && row.reading !== item.reading) continue;
        matchingById.set(row.id, row);
      }
      if (matchingById.size === 1) {
        item.resolved = [...matchingById.values()][0];
      }
    }
  }

  // 4. Bulk-insert all unresolved entries in a single statement.
  const toInsert = items.filter((item) => !item.resolved);
  if (toInsert.length > 0) {
    const uniqueInserts = new Map<
      string,
      {
        visibility: VocabVisibility;
        ownerId: string | null;
        language: string;
        lemma: string;
        reading: string;
        pos: PosCode;
        homonymId: number;
        canonicalKey: string;
        senses: GlossarySense[];
        forms?: FormOverride[];
        externalRef?: string;
      }
    >();

    for (const item of toInsert) {
      const key = naturalKeyString(item.targetKey);
      if (uniqueInserts.has(key)) continue;
      if (item.shadowPublic) {
        const mergedSenses = mergeVocabSenses(item.shadowPublic.senses, item.entry.senses);
        const mergedForms = mergeFormOverrides(item.shadowPublic.forms, item.entry.forms);
        uniqueInserts.set(key, {
          visibility,
          ownerId,
          language,
          lemma: item.shadowPublic.lemma,
          reading: item.shadowPublic.reading,
          pos: item.shadowPublic.pos,
          homonymId: item.shadowPublic.homonymId,
          canonicalKey: item.shadowPublic.canonicalKey,
          senses: mergedSenses.senses,
          forms: mergedForms.forms,
          externalRef: item.entry.externalRef ?? item.shadowPublic.externalRef,
        });
      } else {
        const canonicalKey = deriveVocabKey(
          language,
          {
            lemma: item.lemma,
            reading: item.reading || undefined,
            pos: item.entry.pos,
            homonymId: item.homonymId,
          },
          { ignoreExistingKey: true },
        );
        uniqueInserts.set(key, {
          visibility,
          ownerId,
          language,
          lemma: item.lemma,
          reading: item.reading,
          pos: item.entry.pos,
          homonymId: item.homonymId,
          canonicalKey,
          senses: item.entry.senses,
          forms: item.entry.forms,
          externalRef: item.entry.externalRef,
        });
      }
    }

    const insertedByKey = await insertVocabRowsBatch(db, [...uniqueInserts.values()]);
    const claimedNewKeys = new Set<string>();
    for (const item of toInsert) {
      const key = naturalKeyString(item.targetKey);
      const inserted = insertedByKey.get(key);
      if (!inserted) throw new Error("Failed to upsert vocab entry");
      item.resolved = inserted;
      if (!inserted.existedBefore && !claimedNewKeys.has(key)) {
        item.wasCreated = true;
        claimedNewKeys.add(key);
      }
    }
  }

  // 5. Merge senses/forms/externalRef in memory (folding duplicate hits cleanly) and bulk-update changed rows.
  const latestById = new Map<string, VocabEntryRow>();
  const dirtyIds = new Set<string>();
  const aliasesToEnsure = new Map<string, AliasToEnsure>();

  for (const item of items) {
    if (item.directReuse) continue;
    const base = item.resolved!;
    const current = latestById.get(base.id) ?? base;
    const mergedSenses = mergeVocabSenses(current.senses, item.entry.senses);
    const mergedForms = mergeFormOverrides(current.forms, item.entry.forms);
    const nextExternalRef = current.externalRef ?? item.entry.externalRef;
    const externalRefChanged = nextExternalRef !== current.externalRef;

    const updated: VocabEntryRow = {
      ...current,
      senses: mergedSenses.senses,
      forms: mergedForms.forms,
      externalRef: nextExternalRef,
    };
    latestById.set(base.id, updated);

    if (mergedSenses.changed || mergedForms.changed || externalRefChanged) {
      dirtyIds.add(base.id);
    }

    collectEntryAliases(updated, item.lemma, aliasesToEnsure);
    item.senseMap = mergedSenses.indexMap;
  }

  if (dirtyIds.size > 0) {
    await updateVocabRowsBatch(
      db,
      [...dirtyIds].map((id) => latestById.get(id)!),
    );
  }

  // 6. Bulk-insert all aliases in a single statement.
  if (aliasesToEnsure.size > 0) {
    await insertVocabAliasesBatch(db, [...aliasesToEnsure.values()]);
  }

  const alignedGlossary: GlossaryMap = {};
  const refSenseMaps = new Map<string, number[]>();
  let matched = 0;
  let created = 0;

  for (const item of items) {
    if (item.directReuse) {
      alignedGlossary[item.ref] = item.aligned!;
    } else {
      const finalRow = latestById.get(item.resolved!.id)!;
      alignedGlossary[item.ref] = buildAlignedEntry(
        finalRow,
        finalRow.senses,
        finalRow.forms,
        finalRow.externalRef,
      );
    }
    if (item.senseMap) refSenseMaps.set(item.ref, item.senseMap);
    if (item.wasCreated) created += 1;
    else matched += 1;
  }

  const alignedTranscript = params.transcript.map((line) => {
    if (!line.tokens || line.tokens.length === 0) return line;
    const remapped = remapTokensSenseIndex(line.tokens, refSenseMaps);
    return remapped === line.tokens ? line : { ...line, tokens: remapped };
  });

  const alignedData = remapPresentationBlockTokens(params.data, refSenseMaps);

  return {
    glossary: alignedGlossary,
    transcript: alignedTranscript,
    data: alignedData,
    stats: { matched, created },
  };
}

export async function reviseVocabSense(
  db: VocabDb,
  params: {
    visibility: VocabVisibility;
    ownerId: string | null;
    vocabId: string;
    senseIndex: number;
    spellings: unknown;
  },
): Promise<{
  vocabId: string;
  senseIndex: number;
  spellings: string[];
  previousSpellings: string[];
  cards: { externalId: string | null; refs: string[] }[];
}> {
  const found = await db.query(
    `SELECT id, visibility, owner_id, language, lemma, reading, pos, homonym_id, canonical_key,
            senses, forms, external_ref
       FROM vocab_entries
      WHERE id = $1::uuid
        AND visibility = $2
        AND owner_id IS NOT DISTINCT FROM $3::uuid`,
    [params.vocabId, params.visibility, params.ownerId],
  );
  const current = parseVocabRow(found[0] ?? {});
  if (!current || current.id !== params.vocabId) {
    throw new VocabSyncError(404, "NOT_FOUND", "Vocabulary entry not found", { vocabId: params.vocabId });
  }
  const parsed = parseSenseSpellings(params.spellings, current.reading || undefined);
  if (!parsed.ok) {
    throw new VocabSyncError(400, "INVALID_SPELLINGS", parsed.message, {
      vocabId: current.id,
      lemma: current.lemma,
      reading: current.reading,
      senseIndex: params.senseIndex,
    });
  }
  const previousSpellings = senseSpellings(current.senses[params.senseIndex]);
  const senses = replaceSenseSpellings(current.senses, params.senseIndex, parsed.spellings);
  if (!senses) {
    throw new VocabSyncError(400, "INVALID_SENSE_INDEX", "senseIndex is outside this entry's senses", {
      vocabId: current.id,
      senseIndex: params.senseIndex,
      senseCount: current.senses.length,
    });
  }
  const updated: VocabEntryRow = { ...current, senses };
  if (!sameSpellings(previousSpellings, parsed.spellings)) {
    await updateVocabRowsBatch(db, [updated]);
    await replaceSpellingAliases(db, updated, previousSpellings, parsed.spellings);
  }

  const cardRows = await db.query(
    `SELECT id, external_id, glossary
       FROM feed_items
      WHERE visibility = $1
        AND owner_id IS NOT DISTINCT FROM $2::uuid
        AND glossary IS NOT NULL
        AND EXISTS (
          SELECT 1
            FROM jsonb_each(glossary) AS entry(ref, value)
           WHERE entry.value->>'vocabId' = $3
        )`,
    [params.visibility, params.ownerId, current.id],
  );
  const cards: { externalId: string | null; refs: string[] }[] = [];
  for (const row of cardRows) {
    const glossary = asGlossaryMap(row.glossary);
    if (!glossary || typeof row.id !== "string") continue;
    const patched = patchGlossarySpellings(glossary, current.id, params.senseIndex, parsed.spellings);
    if (patched.refs.length === 0) continue;
    await db.query(`UPDATE feed_items SET glossary = $2::jsonb, updated_at = now() WHERE id = $1::uuid`, [
      row.id,
      JSON.stringify(patched.glossary),
    ]);
    cards.push({
      externalId: typeof row.external_id === "string" ? row.external_id : null,
      refs: patched.refs,
    });
  }
  return {
    vocabId: current.id,
    senseIndex: params.senseIndex,
    spellings: parsed.spellings,
    previousSpellings,
    cards,
  };
}

export async function reviseVocabEntry(
  db: VocabDb,
  params: {
    visibility: VocabVisibility;
    ownerId: string | null;
    vocabId: string;
    lemma?: string;
    reading?: string;
    pos?: PosCode;
    homonymId?: number;
    externalRef?: string | null;
    sense?: {
      index: number;
      gloss?: Partial<Record<"en" | "zh-CN" | "ja", string>>;
      spellings?: string[];
    };
    forms?: { id: string; surface: string }[] | null;
  },
): Promise<{
  vocabId: string;
  previous: { lemma: string; reading: string; pos: PosCode; homonymId: number; key: string };
  lemma: string;
  reading: string;
  pos: PosCode;
  homonymId: number;
  key: string;
  externalRef?: string;
  forms?: FormOverride[];
  senses: GlossarySense[];
  cards: { externalId: string | null; refs: string[] }[];
  spellingsNeedReview: number[];
}> {
  const found = await db.query(
    `SELECT id, visibility, owner_id, language, lemma, reading, pos, homonym_id, canonical_key,
            senses, forms, external_ref
       FROM vocab_entries
      WHERE id = $1::uuid
        AND visibility = $2
        AND owner_id IS NOT DISTINCT FROM $3::uuid`,
    [params.vocabId, params.visibility, params.ownerId],
  );
  const current = parseVocabRow(found[0] ?? {});
  if (!current || current.id !== params.vocabId) {
    throw new VocabSyncError(404, "NOT_FOUND", "Vocabulary entry not found", { vocabId: params.vocabId });
  }

  const lemma = params.lemma ?? current.lemma;
  const reading = params.reading ?? current.reading;
  const pos = params.pos ?? current.pos;
  const homonymId = params.homonymId ?? current.homonymId;
  const externalRef = params.externalRef === undefined ? current.externalRef : params.externalRef ?? undefined;
  let senses = current.senses.map((sense) => (typeof sense === "string" ? sense : { ...sense }));
  let forms = current.forms;

  if (params.sense) {
    if (params.sense.gloss) {
      if (params.sense.index < 0 || params.sense.index >= senses.length) {
        throw new VocabSyncError(400, "INVALID_SENSE_INDEX", "senseIndex is outside this entry's senses", {
          vocabId: current.id,
          senseIndex: params.sense.index,
          senseCount: current.senses.length,
        });
      }
      const glossed = replaceSenseGloss(senses, params.sense.index, params.sense.gloss);
      if (!glossed) {
        throw new VocabSyncError(400, "INVALID_SENSE", "a sense must keep at least one gloss", {
          vocabId: current.id,
          senseIndex: params.sense.index,
        });
      }
      senses = glossed;
    }
    if (params.sense.spellings) {
      const parsed = parseSenseSpellings(params.sense.spellings, reading || undefined);
      if (!parsed.ok) {
        throw new VocabSyncError(400, "INVALID_SPELLINGS", parsed.message, {
          vocabId: current.id,
          lemma,
          reading,
          senseIndex: params.sense.index,
        });
      }
      const replaced = replaceSenseSpellings(senses, params.sense.index, parsed.spellings);
      if (!replaced) {
        throw new VocabSyncError(400, "INVALID_SENSE_INDEX", "senseIndex is outside this entry's senses", {
          vocabId: current.id,
          senseIndex: params.sense.index,
          senseCount: senses.length,
        });
      }
      senses = replaced;
    } else if (!params.sense.gloss) {
      throw new VocabSyncError(400, "INVALID_SENSE", "sense needs gloss or spellings", {
        vocabId: current.id,
        senseIndex: params.sense.index,
      });
    }
  }

  if (params.forms !== undefined) {
    if (params.forms === null) {
      forms = undefined;
    } else {
      const parsedForms = parseFormOverrides(params.forms, pos);
      if (!parsedForms.ok) {
        throw new VocabSyncError(400, "INVALID_FORMS", parsedForms.message, { vocabId: current.id, pos });
      }
      forms = parsedForms.forms.length > 0 ? parsedForms.forms : undefined;
    }
  } else {
    const allowedForms = new Set(allowedFormIdsForPos(pos));
    const illegalForms = (forms ?? []).filter((item) => !allowedForms.has(item.id));
    if (illegalForms.length > 0) {
      throw new VocabSyncError(400, "INVALID_FORMS", `forms are not valid for pos "${pos}"`, {
        vocabId: current.id,
        pos,
        forms: illegalForms.map((item) => item.id),
      });
    }
  }

  const key = deriveVocabKey(current.language, { lemma, reading, pos, homonymId }, { ignoreExistingKey: true });
  const identityChanged =
    lemma !== current.lemma || reading !== current.reading || pos !== current.pos || homonymId !== current.homonymId;
  if (identityChanged) {
    const conflict = await db.query(
      `SELECT id FROM vocab_entries
        WHERE visibility = $1
          AND owner_id IS NOT DISTINCT FROM $2::uuid
          AND language = $3
          AND lemma = $4
          AND reading = $5
          AND pos = $6
          AND homonym_id = $7
          AND id <> $8::uuid`,
      [params.visibility, params.ownerId, current.language, lemma, reading, pos, homonymId, current.id],
    );
    const otherId = typeof conflict[0]?.id === "string" ? conflict[0].id : "";
    if (otherId !== "") {
      throw new VocabSyncError(409, "VOCAB_CONFLICT", "another vocabulary entry already uses this lemma, reading, pos, and homonymId", {
        vocabId: current.id,
        conflictVocabId: otherId,
        lemma,
        reading,
        pos,
        homonymId,
      });
    }
  }

  const updated: VocabEntryRow = {
    ...current,
    lemma,
    reading,
    pos,
    homonymId,
    canonicalKey: key,
    senses,
    forms,
    externalRef,
  };
  await db.query(
    `UPDATE vocab_entries
        SET lemma = $2,
            reading = $3,
            pos = $4,
            homonym_id = $5,
            canonical_key = $6,
            senses = $7::jsonb,
            forms = $8::jsonb,
            external_ref = $9,
            updated_at = now()
      WHERE id = $1::uuid`,
    [
      current.id,
      lemma,
      reading,
      pos,
      homonymId,
      key,
      JSON.stringify(senses),
      forms && forms.length > 0 ? JSON.stringify(forms) : null,
      externalRef ?? null,
    ],
  );

  if (current.reading !== reading && current.reading !== "" && current.reading !== lemma) {
    await db.query(`DELETE FROM vocab_aliases WHERE vocab_id = $1::uuid AND alias_text = $2`, [current.id, current.reading]);
  }
  if (reading !== current.reading && reading !== "" && reading !== lemma) {
    await insertVocabAliasesBatch(db, [
      {
        vocabId: current.id,
        visibility: current.visibility,
        ownerId: current.ownerId,
        language: current.language,
        text: reading,
        kind: "kana",
      },
    ]);
  }
  if (params.sense?.spellings) {
    await replaceSpellingAliases(db, updated, senseSpellings(current.senses[params.sense.index]), params.sense.spellings);
  }

  const spellingsNeedReview = senses.flatMap((sense, index) => {
    const spellings = senseSpellings(sense);
    if (spellings.length === 0) return [];
    const parsed = parseSenseSpellings(spellings, reading || undefined);
    return parsed.ok ? [] : [index];
  });

  const cardRows = await db.query(
    `SELECT id, external_id, glossary
       FROM feed_items
      WHERE visibility = $1
        AND owner_id IS NOT DISTINCT FROM $2::uuid
        AND glossary IS NOT NULL
        AND EXISTS (
          SELECT 1
            FROM jsonb_each(glossary) AS entry(ref, value)
           WHERE entry.value->>'vocabId' = $3
        )`,
    [params.visibility, params.ownerId, current.id],
  );
  const cards: { externalId: string | null; refs: string[] }[] = [];
  for (const row of cardRows) {
    const glossary = asGlossaryMap(row.glossary);
    if (!glossary || typeof row.id !== "string") continue;
    const patched = patchGlossaryVocab(glossary, current.id, {
      lemma,
      reading,
      pos,
      homonymId,
      key,
      senses,
      forms,
      externalRef,
    });
    if (patched.refs.length === 0) continue;
    await db.query(`UPDATE feed_items SET glossary = $2::jsonb, updated_at = now() WHERE id = $1::uuid`, [
      row.id,
      JSON.stringify(patched.glossary),
    ]);
    cards.push({
      externalId: typeof row.external_id === "string" ? row.external_id : null,
      refs: patched.refs,
    });
  }

  return {
    vocabId: current.id,
    previous: {
      lemma: current.lemma,
      reading: current.reading,
      pos: current.pos,
      homonymId: current.homonymId,
      key: current.canonicalKey,
    },
    lemma,
    reading,
    pos,
    homonymId,
    key,
    ...(externalRef ? { externalRef } : {}),
    ...(forms && forms.length > 0 ? { forms } : {}),
    senses,
    cards,
    spellingsNeedReview,
  };
}

async function findVocabByIds(
  db: VocabDb,
  vocabIds: string[],
  ownerId: string | null,
): Promise<Map<string, VocabEntryRow>> {
  const out = new Map<string, VocabEntryRow>();
  if (vocabIds.length === 0) return out;
  const found = await db.query(
    `SELECT id, visibility, owner_id, language, lemma, reading, pos,
            homonym_id, canonical_key, senses, forms, external_ref
       FROM vocab_entries
      WHERE id = ANY($1::uuid[])
        AND (
          (visibility = 'public' AND owner_id IS NULL)
          OR (visibility = 'private' AND owner_id IS NOT DISTINCT FROM $2::uuid)
        )`,
    [vocabIds, ownerId],
  );
  for (const raw of found) {
    const parsed = parseVocabRow(raw);
    if (parsed) out.set(parsed.id, parsed);
  }
  return out;
}

async function findVocabByLemmas(
  db: VocabDb,
  visibility: VocabVisibility,
  ownerId: string | null,
  language: string,
  lemmas: string[],
): Promise<Map<string, VocabEntryRow>> {
  const out = new Map<string, VocabEntryRow>();
  if (lemmas.length === 0) return out;
  const found = await db.query(
    `SELECT id, visibility, owner_id, language, lemma, reading, pos,
            homonym_id, canonical_key, senses, forms, external_ref
       FROM vocab_entries
      WHERE visibility = $1
        AND owner_id IS NOT DISTINCT FROM $2::uuid
        AND language = $3
        AND lemma = ANY($4::text[])`,
    [visibility, ownerId, language, lemmas],
  );
  for (const raw of found) {
    const parsed = parseVocabRow(raw);
    if (parsed) out.set(naturalKeyString(parsed), parsed);
  }
  return out;
}

async function findAliasMatchesBatch(
  db: VocabDb,
  visibility: VocabVisibility,
  ownerId: string | null,
  language: string,
  aliasTexts: string[],
): Promise<Map<string, VocabEntryRow[]>> {
  const out = new Map<string, VocabEntryRow[]>();
  if (aliasTexts.length === 0) return out;
  const found = await db.query(
    `SELECT a.alias_text, v.id, v.visibility, v.owner_id, v.language, v.lemma, v.reading, v.pos,
            v.homonym_id, v.canonical_key, v.senses, v.forms, v.external_ref
       FROM vocab_aliases a
       JOIN vocab_entries v ON v.id = a.vocab_id
      WHERE a.visibility = $1
        AND a.owner_id IS NOT DISTINCT FROM $2::uuid
        AND a.language = $3
        AND a.alias_text = ANY($4::text[])`,
    [visibility, ownerId, language, aliasTexts],
  );
  for (const raw of found) {
    const parsed = parseVocabRow(raw);
    const aliasText = typeof raw.alias_text === "string" ? raw.alias_text : "";
    if (parsed && aliasText !== "") pushMultiMap(out, aliasText, parsed);
  }
  return out;
}

async function insertVocabRowsBatch(
  db: VocabDb,
  rowsToInsert: {
    visibility: VocabVisibility;
    ownerId: string | null;
    language: string;
    lemma: string;
    reading: string;
    pos: PosCode;
    homonymId: number;
    canonicalKey: string;
    senses: GlossarySense[];
    forms?: FormOverride[];
    externalRef?: string;
  }[],
): Promise<Map<string, VocabEntryRow & { existedBefore: boolean }>> {
  const out = new Map<string, VocabEntryRow & { existedBefore: boolean }>();
  if (rowsToInsert.length === 0) return out;

  const valuesSql: string[] = [];
  const params: unknown[] = [];
  let offset = 1;
  for (const row of rowsToInsert) {
    valuesSql.push(
      `($${offset}, $${offset + 1}::uuid, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6}, $${offset + 7}, $${offset + 8}::jsonb, $${offset + 9}::jsonb, $${offset + 10})`,
    );
    params.push(
      row.visibility,
      row.ownerId,
      row.language,
      row.lemma,
      row.reading,
      row.pos,
      row.homonymId,
      row.canonicalKey,
      JSON.stringify(row.senses),
      row.forms && row.forms.length > 0 ? JSON.stringify(row.forms) : null,
      row.externalRef ?? null,
    );
    offset += 11;
  }

  const inserted = await db.query(
    `INSERT INTO vocab_entries (
       visibility, owner_id, language, lemma, reading, pos, homonym_id,
       canonical_key, senses, forms, external_ref
     ) VALUES ${valuesSql.join(", ")}
     ON CONFLICT (visibility, owner_id, language, lemma, reading, pos, homonym_id)
     DO UPDATE SET updated_at = vocab_entries.updated_at
     RETURNING id, visibility, owner_id, language, lemma, reading, pos,
               homonym_id, canonical_key, senses, forms, external_ref,
               (xmax <> 0) AS existed_before`,
    params,
  );

  for (const raw of inserted) {
    const parsed = parseVocabRow(raw);
    if (parsed) {
      out.set(naturalKeyString(parsed), {
        ...parsed,
        existedBefore: Boolean(raw.existed_before),
      });
    }
  }
  return out;
}

async function updateVocabRowsBatch(db: VocabDb, rowsToUpdate: VocabEntryRow[]): Promise<void> {
  if (rowsToUpdate.length === 0) return;
  const valuesSql: string[] = [];
  const params: unknown[] = [];
  let offset = 1;
  for (const row of rowsToUpdate) {
    valuesSql.push(`($${offset}::uuid, $${offset + 1}::text, $${offset + 2}::text, $${offset + 3}::text)`);
    params.push(
      row.id,
      JSON.stringify(row.senses),
      row.forms && row.forms.length > 0 ? JSON.stringify(row.forms) : null,
      row.externalRef ?? null,
    );
    offset += 4;
  }

  await db.query(
    `UPDATE vocab_entries AS v
        SET senses = u.senses::jsonb,
            forms = u.forms::jsonb,
            external_ref = u.external_ref,
            updated_at = now()
       FROM (VALUES ${valuesSql.join(", ")}) AS u(id, senses, forms, external_ref)
      WHERE v.id = u.id`,
    params,
  );
}

async function insertVocabAliasesBatch(db: VocabDb, aliases: AliasToEnsure[]): Promise<void> {
  if (aliases.length === 0) return;
  const valuesSql: string[] = [];
  const params: unknown[] = [];
  let offset = 1;
  for (const alias of aliases) {
    valuesSql.push(
      `($${offset}::uuid, $${offset + 1}, $${offset + 2}::uuid, $${offset + 3}, $${offset + 4}, $${offset + 5})`,
    );
    params.push(alias.vocabId, alias.visibility, alias.ownerId, alias.language, alias.text, alias.kind);
    offset += 6;
  }

  await db.query(
    `INSERT INTO vocab_aliases (vocab_id, visibility, owner_id, language, alias_text, alias_kind)
     VALUES ${valuesSql.join(", ")}
     ON CONFLICT (vocab_id, alias_text) DO NOTHING`,
    params,
  );
}

function buildAlignedEntry(
  row: VocabEntryRow,
  senses: GlossarySense[],
  forms: FormOverride[] | undefined,
  externalRef: string | undefined,
): GlossaryEntry {
  return {
    lemma: row.lemma,
    ...(row.reading !== "" ? { reading: row.reading } : {}),
    pos: row.pos,
    senses,
    ...(forms && forms.length > 0 ? { forms } : {}),
    key: row.canonicalKey,
    vocabId: row.id,
    ...(row.homonymId > 0 ? { homonymId: row.homonymId } : {}),
    ...(externalRef ? { externalRef } : {}),
  };
}

function remapPresentationBlockTokens(
  data: Record<string, unknown>,
  refSenseMaps: Map<string, number[]>,
): Record<string, unknown> {
  if (refSenseMaps.size === 0) return data;
  const presentation = data.presentation;
  if (!presentation || typeof presentation !== "object" || Array.isArray(presentation)) return data;
  const presRecord = presentation as Record<string, unknown>;
  if (!Array.isArray(presRecord.blocks)) return data;
  let changed = false;
  const nextBlocks = presRecord.blocks.map((block) => {
    if (!block || typeof block !== "object" || Array.isArray(block)) return block;
    const blockRecord = block as Record<string, unknown>;
    if (!Array.isArray(blockRecord.tokens) || blockRecord.tokens.length === 0) return block;
    const remapped = remapTokensSenseIndex(blockRecord.tokens as TextToken[], refSenseMaps);
    if (remapped === blockRecord.tokens) return block;
    changed = true;
    return { ...blockRecord, tokens: remapped };
  });
  if (!changed) return data;
  return {
    ...data,
    presentation: {
      ...presRecord,
      blocks: nextBlocks,
    },
  };
}

function sameSpellings(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

function asGlossaryMap(value: unknown): GlossaryMap | null {
  let parsed = value;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  return parsed as GlossaryMap;
}

async function replaceSpellingAliases(
  db: VocabDb,
  row: VocabEntryRow,
  previous: readonly string[],
  next: readonly string[],
): Promise<void> {
  const stillUsed = new Set<string>([row.lemma, row.reading]);
  for (const sense of row.senses) {
    for (const spelling of senseSpellings(sense)) stillUsed.add(spelling);
  }
  const removed = previous.filter((item) => item !== "" && !stillUsed.has(item));
  if (removed.length > 0) {
    await db.query(`DELETE FROM vocab_aliases WHERE vocab_id = $1::uuid AND alias_text = ANY($2::text[])`, [
      row.id,
      removed,
    ]);
  }
  const aliases: AliasToEnsure[] = [];
  for (const spelling of next) {
    if (spelling === row.lemma || spelling === row.reading) continue;
    aliases.push({
      vocabId: row.id,
      visibility: row.visibility,
      ownerId: row.ownerId,
      language: row.language,
      text: spelling,
      kind: /^[\u3040-\u30ff]+$/u.test(spelling) ? "kana" : "orthography",
    });
  }
  await insertVocabAliasesBatch(db, aliases);
}

function parseVocabRow(raw: Record<string, unknown>): VocabEntryRow | null {
  if (typeof raw.id !== "string" || typeof raw.lemma !== "string" || typeof raw.pos !== "string") {
    return null;
  }
  const senses = Array.isArray(raw.senses) ? (raw.senses as GlossarySense[]) : [];
  const forms = Array.isArray(raw.forms) && raw.forms.length > 0 ? (raw.forms as FormOverride[]) : undefined;
  return {
    id: raw.id,
    visibility: raw.visibility === "private" ? "private" : "public",
    ownerId: typeof raw.owner_id === "string" ? raw.owner_id : null,
    language: typeof raw.language === "string" ? raw.language : "und",
    lemma: raw.lemma,
    reading: typeof raw.reading === "string" ? raw.reading : "",
    pos: raw.pos as PosCode,
    homonymId: Number(raw.homonym_id ?? 0),
    canonicalKey: typeof raw.canonical_key === "string" ? raw.canonical_key : "",
    senses,
    forms,
    externalRef: typeof raw.external_ref === "string" && raw.external_ref !== "" ? raw.external_ref : undefined,
  };
}

function toLookupMatch(row: VocabEntryRow, matchedBy: VocabLookupMatch["matchedBy"]): VocabLookupMatch {
  return {
    vocabId: row.id,
    visibility: row.visibility,
    key: row.canonicalKey,
    lemma: row.lemma,
    ...(row.reading !== "" ? { reading: row.reading } : {}),
    pos: row.pos,
    homonymId: row.homonymId,
    senses: row.senses,
    spellingsRequired: glossarySpellingsRequired(row.senses),
    ...(row.forms && row.forms.length > 0 ? { forms: row.forms } : {}),
    ...(row.externalRef ? { externalRef: row.externalRef } : {}),
    matchedBy,
  };
}

function compareLookupMatches(
  a: { row: VocabEntryRow; matchedBy: VocabLookupMatch["matchedBy"] },
  b: { row: VocabEntryRow; matchedBy: VocabLookupMatch["matchedBy"] },
  text: string,
  readingFilter: string | undefined,
  preferPrivate: boolean,
): number {
  const exactA = a.row.lemma === text && (!readingFilter || a.row.reading === readingFilter) ? 0 : 1;
  const exactB = b.row.lemma === text && (!readingFilter || b.row.reading === readingFilter) ? 0 : 1;
  if (exactA !== exactB) return exactA - exactB;

  const prioA = MATCH_PRIORITY[a.matchedBy];
  const prioB = MATCH_PRIORITY[b.matchedBy];
  if (prioA !== prioB) return prioA - prioB;

  if (preferPrivate && a.row.visibility !== b.row.visibility) {
    return a.row.visibility === "private" ? -1 : 1;
  }

  if (a.row.homonymId !== b.row.homonymId) return a.row.homonymId - b.row.homonymId;
  return a.row.canonicalKey.localeCompare(b.row.canonicalKey);
}

function pushMultiMap<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
