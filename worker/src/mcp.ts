import { templateCatalog } from "../../lib/template-schemas";
import { parseToolCall, toolCatalog } from "../../lib/mcp-contract";
import { actorFromRequest } from "./auth";
import { archiveCard, createAudioUpload, createPool, deletePool, getCard, listPools, publishPool, updatePool, upsertCard } from "./cards";
import { createSql } from "./db";
import { ApiError } from "./errors";
import { json, readJson, withCors } from "./http";
import { getVocabOccurrencesMcp, lookupVocab, reviseVocabMcp, reviseVocabSenseMcp } from "./vocab";

type Rpc = { jsonrpc?: string; id?: unknown; method?: string; params?: unknown };

export async function handleMcp(request: Request, env: Env, origin: string | null): Promise<Response> {
  const body = await readJson(request);
  if (Array.isArray(body)) throw new ApiError(400, "INVALID_JSON", "JSON-RPC batches are not supported");
  const rpc = body as Rpc;
  if (rpc.jsonrpc !== "2.0" || typeof rpc.method !== "string") {
    return rpcResponse(request, origin, rpc.id ?? null, { error: { code: -32600, message: "Invalid Request" } });
  }
  if (rpc.method.startsWith("notifications/")) return withCors(new Response(null, { status: 202 }), origin);
  if (rpc.method === "ping") return rpcResponse(request, origin, rpc.id ?? null, { result: {} });
  if (rpc.method === "initialize") {
    return rpcResponse(request, origin, rpc.id ?? null, {
      result: {
        protocolVersion: "2025-03-26",
        capabilities: { tools: { listChanged: false }, resources: {} },
        serverInfo: { name: "listenfeed", version: "0.1.0" },
      },
    });
  }

  const sql = createSql(env.DATABASE_URL);
  const actor = await actorFromRequest(sql, request, "mcp");
  const params = asObject(rpc.params);

  if (rpc.method === "tools/list") {
    return rpcResponse(request, origin, rpc.id ?? null, { result: { tools: toolCatalog() } });
  }
  if (rpc.method === "resources/list") {
    return rpcResponse(request, origin, rpc.id ?? null, {
      result: {
        resources: [
          { uri: "listenfeed://templates", name: "templates", mimeType: "application/json" },
          { uri: "listenfeed://pools", name: "pools", mimeType: "application/json" },
        ],
      },
    });
  }
  if (rpc.method === "resources/read") {
    const uri = typeof params?.uri === "string" ? params.uri : "";
    const payload = uri === "listenfeed://templates" ? templateCatalog() : uri === "listenfeed://pools" ? await listPools(sql, actor) : null;
    if (!payload) throw new ApiError(404, "NOT_FOUND", `Unknown resource ${uri}`);
    return rpcResponse(request, origin, rpc.id ?? null, {
      result: { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(payload) }] },
    });
  }
  if (rpc.method === "tools/call") {
    const name = typeof params?.name === "string" ? params.name : "";
    const parsed = parseToolCall(name, params?.arguments ?? {});
    if (!parsed.ok) {
      return rpcResponse(request, origin, rpc.id ?? null, { result: toolError(parsed.error) });
    }
    try {
      const value = await dispatch(env, sql, actor, parsed.tool);
      return rpcResponse(request, origin, rpc.id ?? null, {
        result: { content: [{ type: "text", text: JSON.stringify(value) }], isError: false },
      });
    } catch (error) {
      if (error instanceof ApiError) return rpcResponse(request, origin, rpc.id ?? null, { result: toolError(error) });
      throw error;
    }
  }
  return rpcResponse(request, origin, rpc.id ?? null, { error: { code: -32601, message: "Method not found" } });
}

async function dispatch(env: Env, sql: ReturnType<typeof createSql>, actor: Awaited<ReturnType<typeof actorFromRequest>>, tool: Extract<ReturnType<typeof parseToolCall>, { ok: true }>["tool"]) {
  switch (tool.name) {
    case "list_pools":
      return listPools(sql, actor, tool.visibility);
    case "create_pool":
      return createPool(env, sql, actor, tool);
    case "update_pool":
      return updatePool(env, sql, actor, tool);
    case "delete_pool":
      return deletePool(env, sql, actor, tool);
    case "create_audio_upload":
      return createAudioUpload(env, sql, actor, tool);
    case "upsert_card":
      return upsertCard(env, sql, actor, tool);
    case "get_card":
      return getCard(sql, actor, tool.externalId, tool.visibility);
    case "lookup_vocab":
      return lookupVocab(sql, actor, tool);
    case "get_vocab_occurrences":
      return getVocabOccurrencesMcp(sql, actor, tool);
    case "revise_vocab_sense":
      return reviseVocabSenseMcp(env, sql, actor, tool);
    case "revise_vocab":
      return reviseVocabMcp(env, sql, actor, tool);
    case "publish_pool":
      return publishPool(env, sql, actor, tool.visibility, tool.tags);
    case "archive_card":
      return archiveCard(env, sql, actor, tool.externalId, tool.visibility, tool.autoPublish);
  }
}

function toolError(error: { code: string; message: string; retryable?: boolean; details?: unknown }) {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({
          code: error.code,
          message: error.message,
          retryable: error.retryable ?? false,
          details: error.details,
        }),
      },
    ],
    isError: true,
  };
}

function rpcResponse(request: Request, origin: string | null, id: unknown, body: Record<string, unknown>): Response {
  const payload = { jsonrpc: "2.0", id, ...body };
  const accept = request.headers.get("Accept") ?? "";
  if (accept.includes("text/event-stream") && !accept.includes("application/json")) {
    return withCors(
      new Response(`event: message\ndata: ${JSON.stringify(payload)}\n\n`, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      }),
      origin,
    );
  }
  return json(payload, origin);
}

function asObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}
