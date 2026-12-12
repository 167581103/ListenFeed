/**
 * Account and MCP calls go to the Worker. On Vercel the browser uses the
 * same-origin `/api` rewrite, so it does not have to reach workers.dev itself.
 * Local dev can set NEXT_PUBLIC_API_BASE_URL to the Worker origin.
 */
export function apiBase(): string {
  const configured = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "").replace(/\/$/, "");
  return configured || "/api";
}
