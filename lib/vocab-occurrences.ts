import type { TranscriptLine } from "./feed-types";
import { isLocalizedMap, type LocalizedText } from "./i18n";
import type { VocabDb, VocabVisibility } from "./vocab-registry";
import { isTokenClickable, type FormId, type GlossaryMap, type PosCode } from "./word-lookup";

export type ExtractedOccurrence = {
  vocabId: string;
  linePosition: number;
  tokenIndex: number;
  surface: string;
  formId: FormId | null;
  senseIndex: number;
  lineText: string;
  lineTranslation: LocalizedText | null;
  startMs: number | null;
  endMs: number | null;
};

export type VocabOccurrenceItem = {
  cardId: string;
  externalId: string;
  seq: number | null;
  cardTitle: LocalizedText;
  visibility: VocabVisibility;
  linePosition: number;
  tokenIndex: number;
  surface: string;
  formId?: FormId;
  senseIndex: number;
  sameSense: boolean;
  sameCard: boolean;
  line: string;
  translation?: LocalizedText;
  startMs?: number;
  endMs?: number;
  audio: { mp3: string; webm?: string };
};

export type VocabSenseOccurrenceGroup = {
  senseIndex: number;
  totalCount: number;
  occurrences: VocabOccurrenceItem[];
};

export type VocabOccurrencesResponse = {
  vocab: {
    vocabId: string;
    visibility: VocabVisibility;
    key: string;
    language: string;
    lemma: string;
    reading?: string;
    pos: PosCode;
    homonymId: number;
    senses: LocalizedText[];
  };
  totalCount: number;
  cardCount: number;
  occurrences: VocabOccurrenceItem[];
  senseGroups: VocabSenseOccurrenceGroup[];
};

const OCCURRENCE_LIMIT_DEFAULT = 10;
const OCCURRENCE_LIMIT_MAX = 50;
const PER_SENSE_LIMIT_DEFAULT = 3;
const PER_SENSE_LIMIT_MAX = 50;

export function extractCardOccurrences(
  glossary: GlossaryMap | undefined,
  transcript: TranscriptLine[],
): ExtractedOccurrence[] {
  if (!glossary) return [];
  const extracted: ExtractedOccurrence[] = [];
  for (const [linePosition, line] of transcript.entries()) {
    if (!line.tokens || line.tokens.length === 0) continue;
    for (const [tokenIndex, token] of line.tokens.entries()) {
      if (!isTokenClickable(token, glossary) || !token.ref) continue;
      const entry = glossary[token.ref];
      if (!entry?.vocabId) continue;
      const senseIndex =
        typeof token.senseIndex === "number" && Number.isInteger(token.senseIndex) && token.senseIndex >= 0
          ? token.senseIndex
          : 0;
      extracted.push({
        vocabId: entry.vocabId,
        linePosition,
        tokenIndex,
        surface: token.text,
        formId: token.formId ?? token.formChain?.[0] ?? null,
        senseIndex,
        lineText: line.line,
        lineTranslation: line.translation ?? null,
        startMs: typeof line.startMs === "number" ? line.startMs : null,
        endMs: typeof line.endMs === "number" ? line.endMs : null,
      });
    }
  }
  return extracted;
}

export async function replaceVocabOccurrences(
  db: VocabDb,
  params: {
    feedItemId: string;
    visibility: VocabVisibility;
    ownerId: string | null;
    glossary: GlossaryMap | undefined;
    transcript: TranscriptLine[];
  },
): Promise<{ count: number }> {
  await db.query("DELETE FROM vocab_occurrences WHERE feed_item_id = $1::uuid", [params.feedItemId]);
  const items = extractCardOccurrences(params.glossary, params.transcript);
  if (items.length === 0) return { count: 0 };

  const valuesSql: string[] = [];
  const sqlParams: unknown[] = [];
  let offset = 1;
  for (const item of items) {
    valuesSql.push(
      `($${offset}::uuid, $${offset + 1}::uuid, $${offset + 2}, $${offset + 3}::uuid, $${offset + 4}, $${offset + 5}, $${offset + 6}, $${offset + 7}, $${offset + 8}, $${offset + 9}, $${offset + 10}::jsonb, $${offset + 11}, $${offset + 12})`,
    );
    sqlParams.push(
      item.vocabId,
      params.feedItemId,
      params.visibility,
      params.ownerId,
      item.linePosition,
      item.tokenIndex,
      item.surface,
      item.formId,
      item.senseIndex,
      item.lineText,
      item.lineTranslation == null ? null : JSON.stringify(item.lineTranslation),
      item.startMs,
      item.endMs,
    );
    offset += 13;
  }

  await db.query(
    `INSERT INTO vocab_occurrences (
       vocab_id, feed_item_id, visibility, owner_id, line_position, token_index,
       surface, form_id, sense_index, line_text, line_translation, start_ms, end_ms
     ) VALUES ${valuesSql.join(", ")}`,
    sqlParams,
  );

  return { count: items.length };
}

export async function deleteVocabOccurrencesForCard(db: VocabDb, feedItemId: string): Promise<void> {
  await db.query("DELETE FROM vocab_occurrences WHERE feed_item_id = $1::uuid", [feedItemId]);
}

export async function queryVocabOccurrences(
  db: VocabDb,
  scope: {
    ownerId: string | null;
    includePrivate: boolean;
    visibility?: VocabVisibility;
  },
  query: {
    vocabId?: string;
    key?: string;
    senseIndex?: number;
    onlySense?: boolean;
    excludeExternalId?: string;
    excludeLinePosition?: number;
    limit?: number;
    perSenseLimit?: number;
  },
): Promise<VocabOccurrencesResponse | null> {
  const searchPrivate =
    scope.visibility === "public"
      ? false
      : scope.includePrivate && scope.ownerId !== null;
  const searchPublic = scope.visibility !== "private";
  const limit = clampLimit(query.limit, OCCURRENCE_LIMIT_DEFAULT, OCCURRENCE_LIMIT_MAX);
  const perSenseLimit = clampLimit(query.perSenseLimit, PER_SENSE_LIMIT_DEFAULT, PER_SENSE_LIMIT_MAX);

  const vocabRow = await resolveTargetVocab(db, {
    vocabId: query.vocabId,
    key: query.key,
    ownerId: scope.ownerId,
    searchPrivate,
    searchPublic,
  });
  if (!vocabRow) return null;

  const occScopeClause =
    searchPrivate && searchPublic
      ? "((o.visibility = 'public' AND o.owner_id IS NULL) OR (o.visibility = 'private' AND o.owner_id = $2::uuid))"
      : searchPrivate
        ? "(o.visibility = 'private' AND o.owner_id = $2::uuid)"
        : "(o.visibility = 'public' AND o.owner_id IS NULL)";
  const params = searchPrivate ? [vocabRow.vocabId, scope.ownerId] : [vocabRow.vocabId];

  const rawRows = await db.query(
    `SELECT o.feed_item_id, o.visibility, o.owner_id, o.line_position, o.token_index,
            o.surface, o.form_id, o.sense_index, o.line_text, o.line_translation,
            o.start_ms, o.end_ms,
            fi.external_id, fi.published_seq, fi.question, fi.card_data,
            aa.content_hash, aa.webm_byte_size
       FROM vocab_occurrences o
       JOIN feed_items fi ON fi.id = o.feed_item_id
       JOIN audio_assets aa ON aa.id = fi.audio_asset_id
      WHERE o.vocab_id = $1::uuid
        AND fi.status = 'published'
        AND ${occScopeClause}
      ORDER BY fi.published_seq DESC NULLS LAST, o.line_position ASC, o.token_index ASC`,
    params,
  );

  const preferredSense =
    typeof query.senseIndex === "number" && Number.isInteger(query.senseIndex) && query.senseIndex >= 0
      ? query.senseIndex
      : undefined;
  const excludeCard = query.excludeExternalId?.trim() || undefined;
  const excludeLine =
    typeof query.excludeLinePosition === "number" && Number.isInteger(query.excludeLinePosition)
      ? query.excludeLinePosition
      : undefined;

  const totalCount = rawRows.length;
  const distinctCards = new Set<string>();
  const parsed: VocabOccurrenceItem[] = [];

  for (const row of rawRows) {
    const cardId = String(row.feed_item_id ?? "");
    const externalId = String(row.external_id ?? "");
    if (!cardId || !externalId) continue;
    distinctCards.add(cardId);

    const linePosition = Number(row.line_position ?? 0);
    if (excludeCard && externalId === excludeCard && excludeLine !== undefined && linePosition === excludeLine) {
      continue;
    }

    const visibility: VocabVisibility = row.visibility === "private" ? "private" : "public";
    const ownerId = typeof row.owner_id === "string" ? row.owner_id : null;
    const hash = String(row.content_hash ?? "");
    const audioBase =
      visibility === "private" && ownerId ? `/users/${ownerId}/audio/${hash}` : `/audio/${hash}`;
    const webmSize = row.webm_byte_size == null ? null : Number(row.webm_byte_size);
    const includeWebm = visibility === "public" || (webmSize != null && webmSize > 0);
    const senseIndex = Number(row.sense_index ?? 0);
    const sameSense = preferredSense === undefined ? true : senseIndex === preferredSense;
    const sameCard = excludeCard ? externalId === excludeCard : false;

    const item: VocabOccurrenceItem = {
      cardId,
      externalId,
      seq: row.published_seq == null ? null : Number(row.published_seq),
      cardTitle: extractCardTitle(row.card_data, row.question),
      visibility,
      linePosition,
      tokenIndex: Number(row.token_index ?? 0),
      surface: String(row.surface ?? ""),
      ...(typeof row.form_id === "string" && row.form_id !== "" ? { formId: row.form_id as FormId } : {}),
      senseIndex,
      sameSense,
      sameCard,
      line: String(row.line_text ?? ""),
      ...(isValidLocalizedText(row.line_translation) ? { translation: row.line_translation } : {}),
      ...(typeof row.start_ms === "number" ? { startMs: row.start_ms } : {}),
      ...(typeof row.end_ms === "number" ? { endMs: row.end_ms } : {}),
      audio: {
        mp3: `${audioBase}/speech.mp3`,
        ...(includeWebm ? { webm: `${audioBase}/speech.webm` } : {}),
      },
    };
    parsed.push(item);
  }

  const filtered =
    query.onlySense && preferredSense !== undefined
      ? parsed.filter((item) => item.senseIndex === preferredSense)
      : parsed;

  // Build per-sense groups first so deduplication keys on (card, line, sense):
  // if the same sentence illustrates two different senses of the same word, each
  // sense keeps its own hit, while repeated hits of the same sense on one line collapse.
  const perSenseMap = new Map<number, Map<string, VocabOccurrenceItem>>();
  for (const item of filtered) {
    let sentenceMap = perSenseMap.get(item.senseIndex);
    if (!sentenceMap) {
      sentenceMap = new Map<string, VocabOccurrenceItem>();
      perSenseMap.set(item.senseIndex, sentenceMap);
    }
    const sentenceKey = `${item.cardId}:${item.linePosition}`;
    if (!sentenceMap.has(sentenceKey)) {
      sentenceMap.set(sentenceKey, item);
    }
  }

  const compareWithinSense = (a: VocabOccurrenceItem, b: VocabOccurrenceItem) => {
    if (a.sameCard !== b.sameCard) return a.sameCard ? 1 : -1;
    const seqA = a.seq ?? -1;
    const seqB = b.seq ?? -1;
    if (seqA !== seqB) return seqB - seqA;
    if (a.linePosition !== b.linePosition) return a.linePosition - b.linePosition;
    return a.tokenIndex - b.tokenIndex;
  };

  const senseGroups: VocabSenseOccurrenceGroup[] = [...perSenseMap.entries()]
    .sort(([a], [b]) => a - b)
    .map(([senseIndex, sentenceMap]) => {
      const sorted = [...sentenceMap.values()].sort(compareWithinSense);
      return {
        senseIndex,
        totalCount: sorted.length,
        occurrences: sorted.slice(0, perSenseLimit),
      };
    });

  // Flat list preserves backward compatibility for MCP and legacy clients,
  // deduplicating multiple hits on the same sentence line while preferring the active sense.
  const bySentence = new Map<string, VocabOccurrenceItem>();
  for (const item of filtered) {
    const sentenceKey = `${item.cardId}:${item.linePosition}`;
    const existing = bySentence.get(sentenceKey);
    if (!existing || (!existing.sameSense && item.sameSense)) {
      bySentence.set(sentenceKey, item);
    }
  }

  const ranked = [...bySentence.values()].sort((a, b) => {
    if (a.sameCard !== b.sameCard) return a.sameCard ? 1 : -1;
    if (a.sameSense !== b.sameSense) return a.sameSense ? -1 : 1;
    const seqA = a.seq ?? -1;
    const seqB = b.seq ?? -1;
    if (seqA !== seqB) return seqB - seqA;
    if (a.linePosition !== b.linePosition) return a.linePosition - b.linePosition;
    return a.tokenIndex - b.tokenIndex;
  });

  return {
    vocab: vocabRow,
    totalCount,
    cardCount: distinctCards.size,
    occurrences: ranked.slice(0, limit),
    senseGroups,
  };
}

async function resolveTargetVocab(
  db: VocabDb,
  params: {
    vocabId?: string;
    key?: string;
    ownerId: string | null;
    searchPrivate: boolean;
    searchPublic: boolean;
  },
): Promise<VocabOccurrencesResponse["vocab"] | null> {
  const scopeClause =
    params.searchPrivate && params.searchPublic
      ? "((visibility = 'public' AND owner_id IS NULL) OR (visibility = 'private' AND owner_id = $2::uuid))"
      : params.searchPrivate
        ? "(visibility = 'private' AND owner_id = $2::uuid)"
        : "(visibility = 'public' AND owner_id IS NULL)";

  let rows: Record<string, unknown>[];
  if (params.vocabId) {
    const sqlParams = params.searchPrivate ? [params.vocabId, params.ownerId] : [params.vocabId];
    rows = await db.query(
      `SELECT id, visibility, language, lemma, reading, pos, homonym_id, canonical_key, senses
         FROM vocab_entries
        WHERE id = $1::uuid
          AND ${scopeClause}
        LIMIT 1`,
      sqlParams,
    );
  } else if (params.key) {
    const sqlParams = params.searchPrivate ? [params.key, params.ownerId] : [params.key];
    rows = await db.query(
      `SELECT id, visibility, language, lemma, reading, pos, homonym_id, canonical_key, senses
         FROM vocab_entries
        WHERE canonical_key = $1
          AND ${scopeClause}
        ORDER BY CASE WHEN visibility = 'private' THEN 0 ELSE 1 END
        LIMIT 1`,
      sqlParams,
    );
  } else {
    return null;
  }

  const row = rows[0];
  if (!row || typeof row.id !== "string" || typeof row.lemma !== "string" || typeof row.pos !== "string") {
    return null;
  }
  const reading = typeof row.reading === "string" && row.reading !== "" ? row.reading : undefined;
  return {
    vocabId: row.id,
    visibility: row.visibility === "private" ? "private" : "public",
    key: String(row.canonical_key ?? ""),
    language: String(row.language ?? "und"),
    lemma: row.lemma,
    ...(reading ? { reading } : {}),
    pos: row.pos as PosCode,
    homonymId: Number(row.homonym_id ?? 0),
    senses: Array.isArray(row.senses) ? (row.senses as LocalizedText[]) : [],
  };
}

function extractCardTitle(cardData: unknown, fallbackQuestion: unknown): LocalizedText {
  if (cardData && typeof cardData === "object" && !Array.isArray(cardData)) {
    const title = (cardData as Record<string, unknown>).title;
    if (isValidLocalizedText(title)) return title;
  }
  return typeof fallbackQuestion === "string" ? fallbackQuestion : "";
}

function isValidLocalizedText(value: unknown): value is LocalizedText {
  if (typeof value === "string" && value !== "") return true;
  return isLocalizedMap(value);
}

function clampLimit(limit: number | undefined, fallback: number, max: number): number {
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1) {
    return fallback;
  }
  return Math.min(limit, max);
}
