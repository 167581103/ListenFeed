// Fill token.reading on transcript lines that already have tokens and a glossary.
// The reading is the pronunciation of that token's form, not a second manuscript.
//
//   npx tsx scripts/cms/backfill-token-readings.ts
//   npx tsx scripts/cms/backfill-token-readings.ts --dry-run
import { readFile } from "node:fs/promises";
import type { TextToken } from "../../lib/word-lookup";
import { sentenceReadingForToken, type GlossaryMap } from "../../lib/word-lookup";
import { closePool, query } from "./db.js";

const dryRun = process.argv.includes("--dry-run");

type LineRow = {
  feed_item_id: string;
  external_id: string;
  position: number;
  line: string;
  tokens: TextToken[] | null;
  glossary: GlossaryMap | null;
};

function withReadings(tokens: TextToken[], glossary: GlossaryMap | null): { tokens: TextToken[]; added: number } {
  let added = 0;
  const next = tokens.map((token) => {
    if (token.reading) return token;
    const entry = token.ref ? glossary?.[token.ref] : undefined;
    const reading = sentenceReadingForToken(token, entry);
    if (!reading) return token;
    added += 1;
    return { ...token, reading };
  });
  return { tokens: next, added };
}

async function backfillGlossaryReadings(): Promise<void> {
  const lines = await query<LineRow>(
    `SELECT fi.id AS feed_item_id, fi.external_id, tl.position, tl.line, tl.tokens, fi.glossary
       FROM transcript_lines tl
       JOIN feed_items fi ON fi.id = tl.feed_item_id
      WHERE fi.status <> 'archived'
        AND jsonb_typeof(tl.tokens) = 'array'
        AND jsonb_array_length(tl.tokens) > 0
      ORDER BY fi.external_id, tl.position`,
  );

  let added = 0;
  let linesChanged = 0;
  for (const row of lines.rows) {
    const tokens = row.tokens ?? [];
    const filled = withReadings(tokens, row.glossary);
    if (filled.added === 0) continue;
    added += filled.added;
    linesChanged += 1;
    if (dryRun) {
      console.log(`[dry-run] ${row.external_id}#${row.position} +${filled.added}`);
      continue;
    }
    await query(
      `UPDATE transcript_lines SET tokens = $3::jsonb WHERE feed_item_id = $1 AND position = $2`,
      [row.feed_item_id, row.position, JSON.stringify(filled.tokens)],
    );
  }
  console.log(`${dryRun ? "[dry-run] " : ""}glossary readings: ${added} token(s) on ${linesChanged} line(s)`);
}

type ContentLine = { line: string; tokens?: TextToken[] };

async function applyNewsTokens(): Promise<void> {
  const raw = await readFile(new URL("../../content/jp-news-daily-2026-10-19.json", import.meta.url), "utf8");
  const items = JSON.parse(raw) as Array<{ externalId: string; transcript: ContentLine[] }>;
  const item = items.find((entry) => entry.externalId === "jp-news-daily-2026-10-19");
  if (!item) return;

  const card = await query<{ id: string }>(
    `SELECT id FROM feed_items WHERE external_id = $1 AND status <> 'archived'`,
    [item.externalId],
  );
  if (card.rows.length === 0) {
    console.log(`no database card for ${item.externalId}`);
    return;
  }
  const feedItemId = card.rows[0].id;
  const dbLines = await query<{ position: number; line: string; tokens: TextToken[] | null }>(
    `SELECT position, line, tokens FROM transcript_lines WHERE feed_item_id = $1 ORDER BY position`,
    [feedItemId],
  );
  if (dbLines.rows.length !== item.transcript.length) {
    throw new Error(
      `${item.externalId} has ${dbLines.rows.length} database lines and ${item.transcript.length} content lines`,
    );
  }

  let written = 0;
  for (let index = 0; index < item.transcript.length; index += 1) {
    const source = item.transcript[index];
    const row = dbLines.rows[index];
    if (row.line !== source.line) {
      throw new Error(`${item.externalId}#${row.position} line does not match the content file`);
    }
    if (!source.tokens || source.tokens.length === 0) continue;
    if (source.tokens.map((token) => token.text).join("") !== source.line) {
      throw new Error(`${item.externalId}#${row.position} tokens do not concatenate to the line`);
    }
    if (JSON.stringify(row.tokens ?? null) === JSON.stringify(source.tokens)) continue;
    written += 1;
    if (dryRun) {
      console.log(`[dry-run] ${item.externalId}#${row.position} tokens ${source.tokens.length}`);
      continue;
    }
    await query(`UPDATE transcript_lines SET tokens = $3::jsonb WHERE feed_item_id = $1 AND position = $2`, [
      feedItemId,
      row.position,
      JSON.stringify(source.tokens),
    ]);
  }
  console.log(`${dryRun ? "[dry-run] " : ""}${item.externalId}: ${written} line(s)`);
}

async function main() {
  await backfillGlossaryReadings();
  await applyNewsTokens();
  await closePool();
}

main().catch(async (error) => {
  console.error(error instanceof Error ? error.message : error);
  await closePool();
  process.exit(1);
});
