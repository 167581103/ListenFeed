import { neon, type NeonQueryFunction } from "@neondatabase/serverless";

export type Sql = NeonQueryFunction<false, false>;

export function createSql(databaseUrl: string): Sql {
  return neon(databaseUrl);
}

export async function rows(sql: Sql, text: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const result = await sql.query(text, params);
  return result as Record<string, unknown>[];
}

export async function one(sql: Sql, text: string, params: unknown[] = []): Promise<Record<string, unknown> | null> {
  const result = await rows(sql, text, params);
  return result[0] ?? null;
}
