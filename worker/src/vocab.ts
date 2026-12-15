import type { ParsedTool } from "../../lib/mcp-contract";
import {
  lookupVocabEntries,
  syncGlossaryToRegistry,
  VocabSyncError,
  type VocabDb,
} from "../../lib/vocab-registry";
import { allows, requireScope, type Actor } from "./auth";
import { rows, type Sql } from "./db";
import { ApiError } from "./errors";

type LookupVocabTool = Extract<ParsedTool, { name: "lookup_vocab" }>;
type UpsertTool = Extract<ParsedTool, { name: "upsert_card" }>;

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
