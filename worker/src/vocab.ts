import type { ParsedTool } from "../../lib/mcp-contract";
import {
  deleteVocabOccurrencesForCard,
  queryVocabOccurrences,
  replaceVocabOccurrences,
} from "../../lib/vocab-occurrences";
import {
  lookupVocabEntries,
  reviseVocabEntry,
  reviseVocabSense,
  syncGlossaryToRegistry,
  VocabSyncError,
  type VocabDb,
} from "../../lib/vocab-registry";
import { rebuildScope } from "./publish";
import { signAudioUrl } from "./audio";
import { actorFromRequest, allows, requireScope, type Actor } from "./auth";
import { createSql, rows, type Sql } from "./db";
import { ApiError } from "./errors";
import { bearer, json } from "./http";
import { resolveAudioEndpoint } from "./private";

type LookupVocabTool = Extract<ParsedTool, { name: "lookup_vocab" }>;
type OccurrencesTool = Extract<ParsedTool, { name: "get_vocab_occurrences" }>;
type ReviseVocabSenseTool = Extract<ParsedTool, { name: "revise_vocab_sense" }>;
type ReviseVocabTool = Extract<ParsedTool, { name: "revise_vocab" }>;
type UpsertTool = Extract<ParsedTool, { name: "upsert_card" }>;

const VOCAB_OCCURRENCES_PATH = /^\/vocab\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/occurrences$/i;

function asVocabDb(sql: Sql): VocabDb {
  return {
    query: (text, params = []) => rows(sql, text, params),
  };
}

export async function lookupVocab(sql: Sql, actor: Actor, tool: LookupVocabTool) {
  if (tool.visibility === "private") {
    requireScope(actor, "private:read");
  }
  const includePrivate = tool.visibility === "public" ? false : allows(actor, "private:read");
  return lookupVocabEntries(
    asVocabDb(sql),
    {
      ownerId: actor.id,
      includePrivate,
      visibility: tool.visibility,
    },
    {
      language: tool.language,
      candidates: tool.candidates,
    },
  );
}

export async function getVocabOccurrencesMcp(sql: Sql, actor: Actor, tool: OccurrencesTool) {
  if (tool.visibility === "private") {
    requireScope(actor, "private:read");
  }
  const includePrivate = tool.visibility === "public" ? false : allows(actor, "private:read");
  const result = await queryVocabOccurrences(
    asVocabDb(sql),
    {
      ownerId: actor.id,
      includePrivate,
      visibility: tool.visibility,
    },
    {
      vocabId: tool.vocabId,
      key: tool.key,
      senseIndex: tool.senseIndex,
      limit: tool.limit,
    },
  );
  if (!result) throw new ApiError(404, "NOT_FOUND", "Vocabulary entry not found");
  return result;
}

export async function reviseVocabSenseMcp(env: Env, sql: Sql, actor: Actor, tool: ReviseVocabSenseTool) {
  if (tool.visibility === "private") requireScope(actor, "private:write");
  else requireScope(actor, "public:publish");
  const ownerId = tool.visibility === "private" ? actor.id : null;
  try {
    const revised = await reviseVocabSense(asVocabDb(sql), {
      visibility: tool.visibility,
      ownerId,
      vocabId: tool.vocabId,
      senseIndex: tool.senseIndex,
      spellings: tool.spellings,
    });
    const rebuilt = revised.cards.length > 0 ? await rebuildScope(env, sql, { visibility: tool.visibility, ownerId }) : [];
    return { ...revised, rebuilt: rebuilt.map((entry) => entry.prefix) };
  } catch (error) {
    if (error instanceof VocabSyncError) {
      throw new ApiError(error.status, error.code, error.message, error.details);
    }
    throw error;
  }
}

export async function reviseVocabMcp(env: Env, sql: Sql, actor: Actor, tool: ReviseVocabTool) {
  if (tool.visibility === "private") requireScope(actor, "private:write");
  else requireScope(actor, "public:publish");
  const ownerId = tool.visibility === "private" ? actor.id : null;
  try {
    const revised = await reviseVocabEntry(asVocabDb(sql), {
      visibility: tool.visibility,
      ownerId,
      vocabId: tool.vocabId,
      lemma: tool.lemma,
      reading: tool.reading,
      pos: tool.pos,
      homonymId: tool.homonymId,
      externalRef: tool.externalRef,
      sense: tool.sense,
      forms: tool.forms,
    });
    const rebuilt = revised.cards.length > 0 ? await rebuildScope(env, sql, { visibility: tool.visibility, ownerId }) : [];
    return { ...revised, rebuilt: rebuilt.map((entry) => entry.prefix) };
  } catch (error) {
    if (error instanceof VocabSyncError) {
      throw new ApiError(error.status, error.code, error.message, error.details);
    }
    throw error;
  }
}

export async function handleVocab(request: Request, env: Env, origin: string | null): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== "GET") {
    throw new ApiError(405, "METHOD_NOT_ALLOWED", "Vocab endpoints use GET");
  }
  const match = VOCAB_OCCURRENCES_PATH.exec(url.pathname);
  if (!match) {
    throw new ApiError(404, "NOT_FOUND", "Unknown vocab route");
  }
  const vocabId = match[1].toLowerCase();
  const sql = createSql(env.DATABASE_URL);

  let actor: Actor | null = null;
  if (bearer(request)) {
    actor = await actorFromRequest(sql, request, "either");
  }
  const includePrivate = actor !== null && allows(actor, "private:read");

  const senseIndex = parseOptionalNonNegativeInt(url.searchParams.get("senseIndex"));
  const onlySenseRaw = url.searchParams.get("onlySense");
  const onlySense = onlySenseRaw === "1" || onlySenseRaw === "true";
  const excludeCard = url.searchParams.get("excludeCard")?.trim() || undefined;
  const excludeLine = parseOptionalNonNegativeInt(url.searchParams.get("excludeLine"));
  const limitRaw = parseOptionalNonNegativeInt(url.searchParams.get("limit"));
  const limit = limitRaw != null ? Math.min(Math.max(1, limitRaw), 50) : 12;
  const perSenseLimitRaw = parseOptionalNonNegativeInt(url.searchParams.get("perSenseLimit"));
  const perSenseLimit = perSenseLimitRaw != null ? Math.min(Math.max(1, perSenseLimitRaw), 50) : 3;

  const result = await queryVocabOccurrences(
    asVocabDb(sql),
    {
      ownerId: actor?.id ?? null,
      includePrivate,
    },
    {
      vocabId,
      senseIndex,
      onlySense,
      excludeExternalId: excludeCard,
      excludeLinePosition: excludeLine,
      limit,
      perSenseLimit,
    },
  );
  if (!result) {
    throw new ApiError(404, "NOT_FOUND", "Vocabulary entry not found");
  }

  if (actor && includePrivate) {
    const audioEndpoint = resolveAudioEndpoint(request, url);
    const signedCache = new Map<string, string>();
    const signOnce = async (path: string) => {
      const cached = signedCache.get(path);
      if (cached) return cached;
      const signed = await signAudioUrl(env, actor.id, path, audioEndpoint);
      signedCache.set(path, signed);
      return signed;
    };
    const seenAudio = new Set<object>();
    const signOccurrences = async (items: typeof result.occurrences) => {
      for (const occ of items) {
        if (occ.visibility !== "private" || seenAudio.has(occ.audio)) continue;
        seenAudio.add(occ.audio);
        occ.audio.mp3 = await signOnce(occ.audio.mp3);
        if (occ.audio.webm) {
          occ.audio.webm = await signOnce(occ.audio.webm);
        }
      }
    };
    await signOccurrences(result.occurrences);
    for (const group of result.senseGroups) {
      await signOccurrences(group.occurrences);
    }
  }

  return json(result, origin, 200, {
    "Cache-Control": actor ? "private, max-age=30" : "public, max-age=60",
  });
}

export async function syncUpsertGlossary(
  sql: Sql,
  ownerId: string | null,
  tool: UpsertTool,
): Promise<{ tool: UpsertTool; stats?: { matched: number; created: number } }> {
  if (!tool.glossary || Object.keys(tool.glossary).length === 0) {
    return { tool };
  }
  try {
    const synced = await syncGlossaryToRegistry(asVocabDb(sql), {
      visibility: tool.visibility,
      ownerId,
      language: tool.features.language,
      glossary: tool.glossary,
      transcript: tool.transcript,
      data: tool.data,
    });
    return {
      tool: {
        ...tool,
        glossary: synced.glossary,
        transcript: synced.transcript,
        data: synced.data,
      },
      stats: synced.stats,
    };
  } catch (error) {
    if (error instanceof VocabSyncError) {
      throw new ApiError(error.status, error.code, error.message, error.details);
    }
    throw error;
  }
}

export async function replaceCardOccurrences(
  sql: Sql,
  feedItemId: string,
  ownerId: string | null,
  tool: UpsertTool,
): Promise<{ count: number }> {
  return replaceVocabOccurrences(asVocabDb(sql), {
    feedItemId,
    visibility: tool.visibility,
    ownerId,
    glossary: tool.glossary,
    transcript: tool.transcript,
  });
}

export async function clearCardOccurrences(sql: Sql, feedItemId: string): Promise<void> {
  await deleteVocabOccurrencesForCard(asVocabDb(sql), feedItemId);
}

function parseOptionalNonNegativeInt(raw: string | null): number | undefined {
  if (raw == null || raw === "") return undefined;
  if (!/^\d+$/.test(raw)) return undefined;
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
}
