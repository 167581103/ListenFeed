import { hashPassword, randomToken, sha256Hex, verifyPassword } from "../../lib/crypto-auth";
import type { Scope } from "../../lib/mcp-contract";
import { SCOPES } from "../../lib/mcp-contract";
import { one, rows, type Sql } from "./db";
import { ApiError } from "./errors";
import { bearer } from "./http";

export type Actor = {
  id: string;
  email: string | null;
  displayName: string;
  role: "owner" | "member";
  kind: "session" | "mcp";
  scopes: string[];
  tokenId?: string;
};

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;

export function allows(actor: Actor, scope: Scope): boolean {
  if (actor.kind === "mcp") return actor.scopes.includes(scope);
  return scope === "private:read";
}

export function requireScope(actor: Actor, scope: Scope): void {
  if (!allows(actor, scope)) {
    throw new ApiError(403, "FORBIDDEN_SCOPE", `This token does not have ${scope}`);
  }
}

export async function register(sql: Sql, input: unknown) {
  const body = asObject(input);
  const email = cleanEmail(body.email);
  const password = cleanPassword(body.password);
  const displayName = cleanName(body.displayName);
  const passwordHash = await hashPassword(password);
  const existing = await one(sql, "SELECT id FROM users WHERE email = $1", [email]);
  if (existing) throw new ApiError(409, "EMAIL_TAKEN", "这个邮箱已经注册了");
  const count = await one(sql, "SELECT count(*)::int AS count FROM users");
  const role = Number(count?.count ?? 0) === 0 ? "owner" : "member";
  const user = await one(
    sql,
    `INSERT INTO users (email, display_name, password_hash, role)
     VALUES ($1, $2, $3, $4)
     RETURNING id, email, display_name, role`,
    [email, displayName, passwordHash, role],
  );
  if (!user) throw new ApiError(500, "INTERNAL", "Could not create the account");
  const token = await issueSession(sql, String(user.id));
  return { token, user: publicUser(user) };
}

export async function login(sql: Sql, input: unknown) {
  const body = asObject(input);
  const email = cleanEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  const user = await one(sql, "SELECT id, email, display_name, role, password_hash FROM users WHERE email = $1", [email]);
  const hash = typeof user?.password_hash === "string" ? user.password_hash : "pbkdf2$1$aaaa$aaaa";
  const matches = await verifyPassword(password, hash);
  if (!user || typeof user.password_hash !== "string" || !matches) {
    throw new ApiError(401, "UNAUTHORIZED", "邮箱或密码不对");
  }
  const token = await issueSession(sql, String(user.id));
  return { token, user: publicUser(user) };
}

export async function logout(sql: Sql, request: Request): Promise<void> {
  const token = bearer(request);
  if (!token?.startsWith("lf_ses_")) return;
  await sql.query(
    "UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL",
    [await sha256Hex(token)],
  );
}

export async function actorFromRequest(sql: Sql, request: Request, kind: "session" | "mcp" | "either"): Promise<Actor> {
  const token = bearer(request);
  if (!token) throw new ApiError(401, "UNAUTHORIZED", "Missing bearer token");
  if (token.startsWith("lf_ses_") && kind !== "mcp") return sessionActor(sql, token);
  if (token.startsWith("lf_tok_") && kind !== "session") return mcpActor(sql, token);
  throw new ApiError(401, "UNAUTHORIZED", "Token is not valid for this endpoint");
}

export async function listTokens(sql: Sql, userId: string) {
  const listed = await rows(
    sql,
    `SELECT id, name, scopes, created_at, last_used_at, expires_at
       FROM api_tokens
      WHERE user_id = $1 AND revoked_at IS NULL
      ORDER BY created_at DESC`,
    [userId],
  );
  return listed.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    scopes: asScopes(row.scopes),
    createdAt: String(row.created_at),
    lastUsedAt: row.last_used_at ? String(row.last_used_at) : null,
    expiresAt: row.expires_at ? String(row.expires_at) : null,
  }));
}

export async function createToken(sql: Sql, actor: Actor, input: unknown) {
  const body = asObject(input);
  if (typeof body.name !== "string" || body.name.trim() === "" || body.name.length > 80) {
    throw new ApiError(400, "INVALID_INPUT", "Token 名称需要 1–80 个字符");
  }
  const requested = parseRequestedScopes(body.scopes, actor.role);
  const token = randomToken("lf_tok_");
  const created = await one(
    sql,
    `INSERT INTO api_tokens (user_id, name, token_hash, scopes)
     VALUES ($1, $2, $3, $4::text[])
     RETURNING id, name, scopes, created_at`,
    [actor.id, body.name.trim(), await sha256Hex(token), requested],
  );
  if (!created) throw new ApiError(500, "INTERNAL", "Could not create the token");
  return {
    token,
    id: String(created.id),
    name: String(created.name),
    scopes: asScopes(created.scopes),
    createdAt: String(created.created_at),
  };
}

export async function revokeToken(sql: Sql, userId: string, tokenId: string): Promise<void> {
  const updated = await one(
    sql,
    `UPDATE api_tokens SET revoked_at = now()
      WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
      RETURNING id`,
    [tokenId, userId],
  );
  if (!updated) throw new ApiError(404, "NOT_FOUND", "Token 不存在");
}

async function sessionActor(sql: Sql, token: string): Promise<Actor> {
  const row = await one(
    sql,
    `SELECT u.id, u.email, u.display_name, u.role
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`,
    [await sha256Hex(token)],
  );
  if (!row) throw new ApiError(401, "UNAUTHORIZED", "登录已过期");
  return {
    id: String(row.id),
    email: typeof row.email === "string" ? row.email : null,
    displayName: String(row.display_name),
    role: row.role === "owner" ? "owner" : "member",
    kind: "session",
    scopes: ["private:read"],
  };
}

async function mcpActor(sql: Sql, token: string): Promise<Actor> {
  const row = await one(
    sql,
    `SELECT t.id AS token_id, t.scopes, u.id, u.email, u.display_name, u.role
       FROM api_tokens t
       JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = $1 AND t.revoked_at IS NULL
        AND (t.expires_at IS NULL OR t.expires_at > now())`,
    [await sha256Hex(token)],
  );
  if (!row) throw new ApiError(401, "UNAUTHORIZED", "MCP token is invalid or revoked");
  await sql.query("UPDATE api_tokens SET last_used_at = now() WHERE id = $1", [row.token_id]);
  return {
    id: String(row.id),
    email: typeof row.email === "string" ? row.email : null,
    displayName: String(row.display_name),
    role: row.role === "owner" ? "owner" : "member",
    kind: "mcp",
    scopes: asScopes(row.scopes),
    tokenId: String(row.token_id),
  };
}

async function issueSession(sql: Sql, userId: string): Promise<string> {
  const token = randomToken(SESSION_PREFIX);
  await sql.query("INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, $2, $3)", [
    userId,
    await sha256Hex(token),
    new Date(Date.now() + SESSION_MS).toISOString(),
  ]);
  return token;
}

const SESSION_PREFIX = "lf_ses_";

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function publicUser(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    email: String(row.email),
    displayName: String(row.display_name),
    role: row.role === "owner" ? "owner" : "member",
  };
}

function cleanEmail(value: unknown): string {
  if (typeof value !== "string" || !EMAIL.test(value.trim().toLowerCase())) {
    throw new ApiError(400, "INVALID_INPUT", "请填写有效的邮箱");
  }
  return value.trim().toLowerCase();
}

function cleanPassword(value: unknown): string {
  if (typeof value !== "string" || value.length < 8 || value.length > 200) {
    throw new ApiError(400, "INVALID_INPUT", "密码至少 8 位");
  }
  return value;
}

function cleanName(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "" || value.trim().length > 80) {
    throw new ApiError(400, "INVALID_INPUT", "名字需要 1–80 个字符");
  }
  return value.trim();
}

function parseRequestedScopes(value: unknown, role: Actor["role"]): Scope[] {
  const fallback: Scope[] = ["private:read", "private:write"];
  const requested = Array.isArray(value) && value.length > 0 ? value : fallback;
  if (requested.some((scope) => typeof scope !== "string" || !(SCOPES as readonly string[]).includes(scope))) {
    throw new ApiError(400, "INVALID_INPUT", "scopes 只能是 private:read、private:write、public:write、public:publish");
  }
  const scopes = [...new Set(requested)] as Scope[];
  if (!scopes.includes("private:read")) scopes.unshift("private:read");
  const publicScope = scopes.some((scope) => scope === "public:write" || scope === "public:publish");
  if (publicScope && role !== "owner") {
    throw new ApiError(403, "FORBIDDEN_SCOPE", "只有第一个账号可以签发公共池 Token");
  }
  return scopes;
}

function asScopes(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((scope): scope is string => typeof scope === "string");
  if (typeof value === "string") return value.replace(/[{}]/g, "").split(",").filter(Boolean);
  return [];
}
