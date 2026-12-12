import { ApiError } from "./errors";

export function allowOrigin(origin: string | null): string | null {
  if (!origin) return null;
  if (origin === "http://localhost:3000" || origin === "http://127.0.0.1:3000") return origin;
  try {
    const url = new URL(origin);
    if (url.protocol !== "https:") return null;
    if (url.hostname === "listenfeed.online" || url.hostname === "www.listenfeed.online") return origin;
    if (url.hostname === "listenfeed-tau.vercel.app") return origin;
    if (url.hostname.endsWith(".vercel.app") && url.hostname.startsWith("listenfeed")) return origin;
  } catch {
    return null;
  }
  return null;
}

export function withCors(response: Response, origin: string | null): Response {
  const headers = new Headers(response.headers);
  const allowed = allowOrigin(origin);
  if (allowed) {
    headers.set("Access-Control-Allow-Origin", allowed);
    headers.set("Vary", "Origin");
  }
  headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept, Mcp-Protocol-Version");
  headers.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  headers.set("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges, ETag");
  headers.set("Access-Control-Max-Age", "86400");
  return new Response(response.body, { status: response.status, headers });
}

export function json(body: unknown, origin: string | null, status = 200): Response {
  return withCors(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    }),
    origin,
  );
}

export function empty(origin: string | null, status = 204): Response {
  return withCors(new Response(null, { status }), origin);
}

export function errorResponse(error: ApiError, origin: string | null): Response {
  return json({ code: error.code, message: error.message, retryable: error.retryable, details: error.details }, origin, error.status);
}

export async function readJson(request: Request): Promise<unknown> {
  const length = Number(request.headers.get("Content-Length") ?? "0");
  if (length > 300_000) throw new ApiError(413, "PAYLOAD_TOO_LARGE", "JSON body exceeds 256 KB");
  try {
    return await request.json();
  } catch {
    throw new ApiError(400, "INVALID_JSON", "Request body must be JSON");
  }
}

export function bearer(request: Request): string | null {
  const header = request.headers.get("Authorization");
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}
