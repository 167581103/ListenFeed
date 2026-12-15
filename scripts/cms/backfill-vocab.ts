// Backfill vocab_entries and vocab_aliases from existing feed_items.glossary rows,
// and write canonical vocabId / key + remapped senseIndex back to each card.
//
// Safe and idempotent to re-run:
//   npm run vocab:backfill
//   npm run vocab:backfill -- --dry-run
import type { TranscriptLine } from "../../lib/feed-types";
import { syncGlossaryToRegistry, type VocabDb } from "../../lib/vocab-registry";
import type { GlossaryMap, TextToken } from "../../lib/word-lookup";
import { closePool, getPool, query } from "./db.js";

const dryRun = process.argv.includes("--dry-run");

const vocabDb: VocabDb = {
  query: async (text, params = []) => (await query<Record<string, unknown>>(text, params)).rows,
};

async function main() {
  getPool();
  const cards = await query<{
    id: string;
    external_id: string;
    visibility: "public" | "private";
    owner_id: string | null;
    language: string | null;
    card_data: Record<string, unknown> | null;
    glossary: GlossaryMap | null;
  }>(
    `SELECT id, external_id, visibility, owner_id, language, card_data, glossary
       FROM feed_items
      WHERE status <> 'archived'
        AND glossary IS NOT NULL
      ORDER BY published_seq ASC NULLS LAST, created_at ASC`,
  );

  console.log(`Found ${cards.rows.length} card(s) with glossary${dryRun ? " [dry-run]" : ""}.`);
  let totalMatched = 0;
  let totalCreated = 0;

  for (const card of cards.rows) {
    const glossary = card.glossary;
    if (!glossary || Object.keys(glossary).length === 0) continue;

    const lineRows = await query<{
      position: number;
      speaker_label: string;
      line: string;
      tokens: TextToken[] | null;
    }>(
      `SELECT position, speaker_label, line, tokens
         FROM transcript_lines
        WHERE feed_item_id = $1
        ORDER BY position ASC`,
      [card.id],
    );

    const transcript: TranscriptLine[] = lineRows.rows.map((row) => ({
      speaker: row.speaker_label,
      line: row.line,
      terms: [],
      ...(Array.isArray(row.tokens) && row.tokens.length > 0 ? { tokens: row.tokens } : {}),
    }));

    if (dryRun) {
      console.log(
        `[dry-run] ${card.visibility}:${card.external_id} (${Object.keys(glossary).length} entries, ${transcript.length} lines)`,
      );
      continue;
    }

    await query("BEGIN");
    try {
      const synced = await syncGlossaryToRegistry(vocabDb, {
        visibility: card.visibility,
        ownerId: card.owner_id,
        language: card.language ?? undefined,
        glossary,
        transcript,
        data: card.card_data ?? {},
      });

      await query(
        `UPDATE feed_items
            SET glossary = $2::jsonb,
                card_data = $3::jsonb,
                updated_at = now()
          WHERE id = $1`,
        [card.id, JSON.stringify(synced.glossary), JSON.stringify(synced.data)],
      );

      for (let i = 0; i < synced.transcript.length; i += 1) {
        const nextTokens = synced.transcript[i].tokens;
        const prevTokens = lineRows.rows[i]?.tokens;
        if (JSON.stringify(nextTokens ?? null) !== JSON.stringify(prevTokens ?? null)) {
          await query(
            `UPDATE transcript_lines
                SET tokens = $3::jsonb
              WHERE feed_item_id = $1 AND position = $2`,
            [card.id, lineRows.rows[i].position, nextTokens ? JSON.stringify(nextTokens) : null],
          );
        }
      }

      await query("COMMIT");
      totalMatched += synced.stats.matched;
      totalCreated += synced.stats.created;
      console.log(
        `Synced ${card.visibility}:${card.external_id} (created=${synced.stats.created}, matched=${synced.stats.matched})`,
      );
    } catch (error) {
      await query("ROLLBACK");
      throw error;
    }
  }

  console.log(`Backfill complete (created=${totalCreated}, matched=${totalMatched}).`);
  await closePool();
}

main().catch(async (err) => {
  console.error(`vocab:backfill failed: ${err instanceof Error ? err.message : err}`);
  await closePool();
  process.exit(1);
});
