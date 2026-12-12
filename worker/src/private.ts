import { actorFromRequest } from "./auth";
import { rewriteAudioFields, verifyAudioSignature } from "./audio";
import { createSql } from "./db";
import { ApiError } from "./errors";
import { createToken, listTokens, login, logout, register, revokeToken } from "./auth";
import { json, readJson, withCors } from "./http";

export async function handleAuth(request: Request, env: Env, origin: string | null): Promise<Response> {
  const url = new URL(request.url);
  const sql = createSql(env.DATABASE_URL);
  if (request.method === "POST" && url.pathname === "/auth/register") {
    return json(await register(sql, await readJson(request)), origin, 201);
  }
  if (request.method === "POST" && url.pathname === "/auth/login") {
    return json(await login(sql, await readJson(request)), origin);
  }
  if (request.method === "POST" && url.pathname === "/auth/logout") {
    await logout(sql, request);
    return json({ ok: true }, origin);
  }
  const actor = await actorFromRequest(sql, request, "session");
  if (request.method === "GET" && url.pathname === "/auth/me") {
    return json({ user: { id: actor.id, email: actor.email, displayName: actor.displayName, role: actor.role } }, origin);
  }
  if (request.method === "GET" && url.pathname === "/auth/tokens") {
    return json({ tokens: await listTokens(sql, actor.id) }, origin);
  }
  if (request.method === "POST" && url.pathname === "/auth/tokens") {
    return json(await createToken(sql, actor, await readJson(request)), origin, 201);
  }
  const tokenMatch = /^\/auth\/tokens\/([0-9a-f-]{36})$/i.exec(url.pathname);
  if (request.method === "DELETE" && tokenMatch) {
    await revokeToken(sql, actor.id, tokenMatch[1]);
    return json({ ok: true }, origin);
  }
  throw new ApiError(404, "NOT_FOUND", "Unknown auth route");
}

export async function handlePrivate(request: Request, env: Env, origin: string | null): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "GET" && url.pathname === "/private/audio") {
    const { key } = await verifyAudioSignature(env, url);
    return audioResponse(request, env.PRIVATE, key);
  }
  if (request.method !== "GET" || !url.pathname.startsWith("/private/feed/")) {
    throw new ApiError(404, "NOT_FOUND", "Unknown private route");
  }
  const sql = createSql(env.DATABASE_URL);
  const actor = await actorFromRequest(sql, request, "either");
  const suffix = url.pathname.slice("/private/feed/".length);
  if (!isFeedKey(suffix)) throw new ApiError(404, "NOT_FOUND", "Unknown feed object");
  const object = await env.PRIVATE.get(`users/${actor.id}/feed/${suffix}`);
  if (!object) throw new ApiError(404, "NOT_FOUND", "This pool has no snapshot yet");
  const raw = await object.text();
  const body = raw.trim().startsWith("{") || raw.trim().startsWith("[")
    ? await rewriteAudioFields(env, actor.id, url.origin, raw)
    : raw;
  return withCors(
    new Response(body, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, max-age=30",
      },
    }),
    origin,
  );
}

function byteSpan(size: number, range: R2Range): { start: number; end: number } {
  if ("suffix" in range) {
    const start = Math.max(0, size - range.suffix);
    return { start, end: Math.max(start, size - 1) };
  }
  const start = range.offset ?? 0;
  const length = range.length ?? Math.max(0, size - start);
  return { start, end: start + length - 1 };
}

function isFeedKey(suffix: string): boolean {
  if (suffix === "index.json") return true;
  return /^(all|tags\/[a-z0-9][a-z0-9-]{0,47})\/(?:latest|page-\d{5})\.json$/.test(suffix);
}

async function audioResponse(request: Request, bucket: R2Bucket, key: string): Promise<Response> {
  const range = request.headers.get("Range");
  const object = await bucket.get(key, range ? { range: request.headers } : undefined);
  if (!object) throw new ApiError(404, "NOT_FOUND", "Audio not found");
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("Accept-Ranges", "bytes");
  headers.set("Cache-Control", "private, max-age=300");
  headers.set("ETag", object.httpEtag);
  const ranged = object.range;
  if (ranged) {
    const span = byteSpan(object.size, ranged);
    headers.set("Content-Range", `bytes ${span.start}-${span.end}/${object.size}`);
    headers.set("Content-Length", String(span.end - span.start + 1));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set("Content-Length", String(object.size));
  return new Response(object.body, { status: 200, headers });
}
