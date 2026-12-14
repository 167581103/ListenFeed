import { actorFromRequest } from "./auth";
import { rewriteAudioFields, verifyAudioSignature } from "./audio";
import { createSql } from "./db";
import { ApiError } from "./errors";
import { createToken, listTokens, login, logout, register, revokeToken, updateUserPreferences } from "./auth";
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
    return json(
      {
        user: {
          id: actor.id,
          email: actor.email,
          displayName: actor.displayName,
          role: actor.role,
          locale: actor.locale,
          translationLocale: actor.translationLocale,
        },
      },
      origin,
    );
  }
  if (request.method === "PATCH" && url.pathname === "/auth/preferences") {
    return json(await updateUserPreferences(sql, actor.id, await readJson(request)), origin);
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
  if ((request.method === "GET" || request.method === "HEAD") && url.pathname === "/private/audio") {
    const { key } = await verifyAudioSignature(env, url);
    return audioResponse(request, env.PRIVATE, key, origin);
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
  const audioEndpoint = resolveAudioEndpoint(request, url);
  const body = raw.trim().startsWith("{") || raw.trim().startsWith("[")
    ? await rewriteAudioFields(env, actor.id, audioEndpoint, raw)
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

function isProxyHost(host: string): boolean {
  return (
    host === "listenfeed.online" ||
    host === "www.listenfeed.online" ||
    (host.endsWith(".vercel.app") && host.startsWith("listenfeed"))
  );
}

export function resolveAudioEndpoint(request: Request, url: URL): string {
  if (!url.hostname.toLowerCase().endsWith(".workers.dev")) {
    return new URL("/private/audio", url.origin).toString();
  }
  const forwarded = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim().toLowerCase();
  if (forwarded && isProxyHost(forwarded)) return `https://${forwarded}/api/private/audio`;
  for (const header of [request.headers.get("origin"), request.headers.get("referer")]) {
    if (!header) continue;
    try {
      const parsed = new URL(header);
      if (parsed.protocol === "https:" && isProxyHost(parsed.hostname.toLowerCase())) {
        return `https://${parsed.host}/api/private/audio`;
      }
    } catch {
      // Ignore malformed header.
    }
  }
  return new URL("/private/audio", url.origin).toString();
}

function byteSpan(size: number, range: R2Range): { start: number; end: number } {
  if ("suffix" in range && typeof range.suffix === "number") {
    const start = Math.max(0, size - range.suffix);
    return { start, end: Math.max(start, size - 1) };
  }
  const start = "offset" in range && typeof range.offset === "number" ? range.offset : 0;
  const length = "length" in range && typeof range.length === "number" ? range.length : Math.max(0, size - start);
  return { start, end: Math.min(size - 1, start + length - 1) };
}

function isFeedKey(suffix: string): boolean {
  if (suffix === "index.json") return true;
  return /^(all|tags\/[a-z0-9][a-z0-9-]{0,47})\/(?:latest|page-\d{5})\.json$/.test(suffix);
}

async function audioResponse(
  request: Request,
  bucket: R2Bucket,
  key: string,
  origin: string | null,
): Promise<Response> {
  if (request.method === "HEAD") {
    const head = await bucket.head(key);
    if (!head) throw new ApiError(404, "NOT_FOUND", "Audio not found");
    const headers = new Headers();
    head.writeHttpMetadata(headers);
    headers.set("Accept-Ranges", "bytes");
    headers.set("Cache-Control", "private, max-age=300");
    headers.set("ETag", head.httpEtag);
    headers.set("Content-Length", String(head.size));
    return withCors(new Response(null, { status: 200, headers }), origin);
  }
  const range = request.headers.get("Range");
  const object = await bucket.get(key, range ? { range: request.headers } : undefined);
  if (!object) throw new ApiError(404, "NOT_FOUND", "Audio not found");
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("Accept-Ranges", "bytes");
  headers.set("Cache-Control", "private, max-age=300");
  headers.set("ETag", object.httpEtag);
  const ranged = object.range;
  if (range && ranged) {
    const span = byteSpan(object.size, ranged);
    headers.set("Content-Range", `bytes ${span.start}-${span.end}/${object.size}`);
    headers.set("Content-Length", String(span.end - span.start + 1));
    return withCors(new Response(object.body, { status: 206, headers }), origin);
  }
  headers.set("Content-Length", String(object.size));
  return withCors(new Response(object.body, { status: 200, headers }), origin);
}
