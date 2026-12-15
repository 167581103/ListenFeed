import type { TranscriptLine } from "./feed-types";
import type { LocalizedText } from "./i18n";
import {
  deriveVocabKey,
  mergeFormOverrides,
  mergeVocabSenses,
  normalizeHomonymId,
  normalizeLanguageCode,
  remapTokensSenseIndex,
  type FormOverride,
  type GlossaryEntry,
  type GlossaryMap,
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
  senses: LocalizedText[];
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
  senses: LocalizedText[];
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
  const alignedGlossary: GlossaryMap = {};
  const refSenseMaps = new Map<string, number[]>();
  let matched = 0;
  let created = 0;

  for (const [ref, entry] of Object.entries(params.glossary)) {
    const outcome = await syncSingleEntry(db, {
      visibility: params.visibility,
      ownerId: params.ownerId,
      language,
      ref,
      entry,
    });
    alignedGlossary[ref] = outcome.entry;
    if (outcome.senseMap) refSenseMaps.set(ref, outcome.senseMap);
    if (outcome.wasCreated) created += 1;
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

async function syncSingleEntry(
  db: VocabDb,
  params: {
    visibility: VocabVisibility;
    ownerId: string | null;
    language: string;
    ref: string;
    entry: GlossaryEntry;
  },
): Promise<{ entry: GlossaryEntry; senseMap?: number[]; wasCreated: boolean }> {
  const { visibility, ownerId, language, ref, entry } = params;
  const lemma = entry.lemma.trim();
  const reading = (entry.reading ?? "").trim();
  const homonymId = normalizeHomonymId(entry.homonymId);

  let target: VocabEntryRow | null = null;

  if (entry.vocabId) {
    const byId = await findVocabById(db, entry.vocabId, ownerId);
    if (!byId) {
      throw new VocabSyncError(
        400,
        "INVALID_VOCAB_ID",
        `glossary.${ref}.vocabId "${entry.vocabId}" does not exist or is not accessible`,
        { ref, vocabId: entry.vocabId },
      );
    }
    if (byId.language !== language || byId.pos !== entry.pos) {
      throw new VocabSyncError(
        400,
        "INVALID_VOCAB_ID",
        `glossary.${ref}.vocabId "${entry.vocabId}" does not match language "${language}" and pos "${entry.pos}"`,
        { ref, vocabId: entry.vocabId, expectedLanguage: byId.language, expectedPos: byId.pos },
      );
    }
    const isSameScope = byId.visibility === visibility && byId.ownerId === ownerId;
    if (isSameScope) {
      target = byId;
    } else if (visibility === "private" && byId.visibility === "public") {
      const merged = mergeVocabSenses(byId.senses, entry.senses);
      const mergedForms = mergeFormOverrides(byId.forms, entry.forms);
      const canReusePublicDirectly = !merged.changed && !mergedForms.changed;
      if (canReusePublicDirectly) {
        return {
          entry: buildAlignedEntry(byId, byId.senses, byId.forms, byId.externalRef),
          senseMap: merged.indexMap,
          wasCreated: false,
        };
      }
      // Private card adds custom senses/forms; shadow under private scope without mutating public vocab.
      target = await findVocabByNaturalKey(
        db,
        visibility,
        ownerId,
        language,
        byId.lemma,
        byId.reading,
        byId.pos,
        byId.homonymId,
      );
      if (!target) {
        const inserted = await insertVocabRow(db, {
          visibility,
          ownerId,
          language,
          lemma: byId.lemma,
          reading: byId.reading,
          pos: byId.pos,
          homonymId: byId.homonymId,
          canonicalKey: byId.canonicalKey,
          senses: merged.senses,
          forms: mergedForms.forms,
          externalRef: entry.externalRef ?? byId.externalRef,
        });
        await ensureVocabAliases(db, inserted, lemma);
        return {
          entry: buildAlignedEntry(inserted, inserted.senses, inserted.forms, inserted.externalRef),
          senseMap: merged.indexMap,
          wasCreated: true,
        };
      }
    } else {
      throw new VocabSyncError(
        403,
        "FORBIDDEN_SCOPE",
        `glossary.${ref}.vocabId "${entry.vocabId}" belongs to a private scope and cannot be referenced by a public card`,
        { ref, vocabId: entry.vocabId },
      );
    }
  }

  if (!target) {
    target = await findVocabByNaturalKey(db, visibility, ownerId, language, lemma, reading, entry.pos, homonymId);
  }

  if (!target && homonymId === 0) {
    target = await findUniqueAliasMatch(db, visibility, ownerId, language, lemma, reading, entry.pos);
  }

  if (target) {
    const mergedSenses = mergeVocabSenses(target.senses, entry.senses);
    const mergedForms = mergeFormOverrides(target.forms, entry.forms);
    const nextExternalRef = target.externalRef ?? entry.externalRef;
    const externalRefChanged = nextExternalRef !== target.externalRef;

    if (mergedSenses.changed || mergedForms.changed || externalRefChanged) {
      await db.query(
        `UPDATE vocab_entries
            SET senses = $2::jsonb,
                forms = $3::jsonb,
                external_ref = $4,
                updated_at = now()
          WHERE id = $1`,
        [
          target.id,
          JSON.stringify(mergedSenses.senses),
          mergedForms.forms ? JSON.stringify(mergedForms.forms) : null,
          nextExternalRef ?? null,
        ],
      );
    }

    await ensureVocabAliases(db, target, lemma);
    return {
      entry: buildAlignedEntry(target, mergedSenses.senses, mergedForms.forms, nextExternalRef),
      senseMap: mergedSenses.indexMap,
      wasCreated: false,
    };
  }

  const canonicalKey = deriveVocabKey(
    language,
    { lemma, reading: reading || undefined, pos: entry.pos, homonymId },
    { ignoreExistingKey: true },
  );
  const inserted = await insertVocabRow(db, {
    visibility,
    ownerId,
    language,
    lemma,
    reading,
    pos: entry.pos,
    homonymId,
    canonicalKey,
    senses: entry.senses,
    forms: entry.forms,
    externalRef: entry.externalRef,
  });

  // Handle race where a concurrent upsert inserted the same natural key first.
  const mergedSenses = mergeVocabSenses(inserted.senses, entry.senses);
  const mergedForms = mergeFormOverrides(inserted.forms, entry.forms);
  const nextExternalRef = inserted.externalRef ?? entry.externalRef;
  if (mergedSenses.changed || mergedForms.changed || nextExternalRef !== inserted.externalRef) {
    await db.query(
      `UPDATE vocab_entries
          SET senses = $2::jsonb,
              forms = $3::jsonb,
              external_ref = $4,
              updated_at = now()
        WHERE id = $1`,
      [
        inserted.id,
        JSON.stringify(mergedSenses.senses),
        mergedForms.forms ? JSON.stringify(mergedForms.forms) : null,
        nextExternalRef ?? null,
      ],
    );
  }

  await ensureVocabAliases(db, inserted, lemma);
  return {
    entry: buildAlignedEntry(inserted, mergedSenses.senses, mergedForms.forms, nextExternalRef),
    senseMap: mergedSenses.indexMap,
    wasCreated: !inserted.existedBefore,
  };
}

async function findVocabById(db: VocabDb, vocabId: string, ownerId: string | null): Promise<VocabEntryRow | null> {
  const found = await db.query(
    `SELECT id, visibility, owner_id, language, lemma, reading, pos,
            homonym_id, canonical_key, senses, forms, external_ref
       FROM vocab_entries
      WHERE id = $1::uuid
        AND (
          (visibility = 'public' AND owner_id IS NULL)
          OR (visibility = 'private' AND owner_id IS NOT DISTINCT FROM $2::uuid)
        )
      LIMIT 1`,
    [vocabId, ownerId],
  );
  return found[0] ? parseVocabRow(found[0]) : null;
}

async function findVocabByNaturalKey(
  db: VocabDb,
  visibility: VocabVisibility,
  ownerId: string | null,
  language: string,
  lemma: string,
  reading: string,
  pos: PosCode,
  homonymId: number,
): Promise<VocabEntryRow | null> {
  const found = await db.query(
    `SELECT id, visibility, owner_id, language, lemma, reading, pos,
            homonym_id, canonical_key, senses, forms, external_ref
       FROM vocab_entries
      WHERE visibility = $1
        AND owner_id IS NOT DISTINCT FROM $2::uuid
        AND language = $3
        AND lemma = $4
        AND reading = $5
        AND pos = $6
        AND homonym_id = $7
      LIMIT 1`,
    [visibility, ownerId, language, lemma, reading, pos, homonymId],
  );
  return found[0] ? parseVocabRow(found[0]) : null;
}

async function findUniqueAliasMatch(
  db: VocabDb,
  visibility: VocabVisibility,
  ownerId: string | null,
  language: string,
  lemma: string,
  reading: string,
  pos: PosCode,
): Promise<VocabEntryRow | null> {
  const found = await db.query(
    `SELECT v.id, v.visibility, v.owner_id, v.language, v.lemma, v.reading, v.pos,
            v.homonym_id, v.canonical_key, v.senses, v.forms, v.external_ref
       FROM vocab_aliases a
       JOIN vocab_entries v ON v.id = a.vocab_id
      WHERE a.visibility = $1
        AND a.owner_id IS NOT DISTINCT FROM $2::uuid
        AND a.language = $3
        AND a.alias_text = $4
        AND v.pos = $5
        AND ($6 = '' OR v.reading = '' OR v.reading = $6)
      LIMIT 2`,
    [visibility, ownerId, language, lemma, pos, reading],
  );
  if (found.length !== 1) return null;
  return parseVocabRow(found[0]);
}

async function insertVocabRow(
  db: VocabDb,
  row: {
    visibility: VocabVisibility;
    ownerId: string | null;
    language: string;
    lemma: string;
    reading: string;
    pos: PosCode;
    homonymId: number;
    canonicalKey: string;
    senses: LocalizedText[];
    forms?: FormOverride[];
    externalRef?: string;
  },
): Promise<VocabEntryRow & { existedBefore: boolean }> {
  const inserted = await db.query(
    `INSERT INTO vocab_entries (
       visibility, owner_id, language, lemma, reading, pos, homonym_id,
       canonical_key, senses, forms, external_ref
     ) VALUES (
       $1, $2::uuid, $3, $4, $5, $6, $7,
       $8, $9::jsonb, $10::jsonb, $11
     )
     ON CONFLICT (visibility, owner_id, language, lemma, reading, pos, homonym_id)
     DO UPDATE SET updated_at = vocab_entries.updated_at
     RETURNING id, visibility, owner_id, language, lemma, reading, pos,
               homonym_id, canonical_key, senses, forms, external_ref,
               (xmax <> 0) AS existed_before`,
    [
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
    ],
  );
  const parsed = inserted[0] ? parseVocabRow(inserted[0]) : null;
  if (!parsed) throw new Error("Failed to upsert vocab entry");
  return { ...parsed, existedBefore: Boolean(inserted[0]?.existed_before) };
}

async function ensureVocabAliases(db: VocabDb, row: VocabEntryRow, incomingLemma: string): Promise<void> {
  const aliases: { text: string; kind: "kana" | "orthography" }[] = [];
  if (row.reading !== "" && row.reading !== row.lemma) {
    aliases.push({ text: row.reading, kind: "kana" });
  }
  const trimmedIncoming = incomingLemma.trim();
  if (trimmedIncoming !== "" && trimmedIncoming !== row.lemma && trimmedIncoming !== row.reading) {
    aliases.push({ text: trimmedIncoming, kind: "orthography" });
  }
  for (const alias of aliases) {
    await db.query(
      `INSERT INTO vocab_aliases (vocab_id, visibility, owner_id, language, alias_text, alias_kind)
       VALUES ($1::uuid, $2, $3::uuid, $4, $5, $6)
       ON CONFLICT (vocab_id, alias_text) DO NOTHING`,
      [row.id, row.visibility, row.ownerId, row.language, alias.text, alias.kind],
    );
  }
}

function buildAlignedEntry(
  row: VocabEntryRow,
  senses: LocalizedText[],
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

function parseVocabRow(raw: Record<string, unknown>): VocabEntryRow | null {
  if (typeof raw.id !== "string" || typeof raw.lemma !== "string" || typeof raw.pos !== "string") {
    return null;
  }
  const senses = Array.isArray(raw.senses) ? (raw.senses as LocalizedText[]) : [];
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
