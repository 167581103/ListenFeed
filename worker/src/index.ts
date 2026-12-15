import { ApiError } from "./errors";
import { resolveRequestLocale } from "../../lib/i18n/locale";
import { empty, errorResponse, json } from "./http";
import { handleMcp } from "./mcp";
import { handleAuth, handlePrivate } from "./private";
import { handleVocab } from "./vocab";

export default {
  async fetch(request, env): Promise<Response> {
    const origin = request.headers.get("Origin");
    try {
      if (request.method === "OPTIONS") return empty(origin, 204);
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/health") return json({ ok: true }, origin);
      if (request.method === "GET" && url.pathname === "/locale") {
        return json(resolveRequestLocale(request), origin, 200, {
          "Cache-Control": "no-store",
          Vary: "Origin, Accept-Language, CF-IPCountry, X-Vercel-IP-Country",
        });
      }
      if (url.pathname === "/mcp") {
        if (request.method !== "POST") throw new ApiError(405, "METHOD_NOT_ALLOWED", "MCP uses POST");
        return await handleMcp(request, env, origin);
      }
      if (url.pathname.startsWith("/auth")) return await handleAuth(request, env, origin);
      if (url.pathname.startsWith("/private/")) return await handlePrivate(request, env, origin);
      if (url.pathname.startsWith("/vocab/")) return await handleVocab(request, env, origin);
      throw new ApiError(404, "NOT_FOUND", "Not found");
    } catch (error) {
      if (error instanceof ApiError) return errorResponse(error, origin);
      console.log(JSON.stringify({ level: "error", message: error instanceof Error ? error.message : "unknown" }));
      return errorResponse(new ApiError(500, "INTERNAL", "Internal error"), origin);
    }
  },
} satisfies ExportedHandler<Env>;
