// Publish job: project published content into paginated static JSON on R2.
// Public items are written to feed/public/... and the legacy feed/latest.json.
// Private items are written to the private bucket under users/<id>/feed/...
// Pages are written before each latest.json pointer.
//
// Usage:
//   npm run feed:publish -- [--page-size 20] [--catalog-version 1]
//   npm run feed:publish -- --out .feed-out [--page-size 20]
//   npm run feed:publish -- --dry-run
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { FEED_ITEM_SELECT, toPublishableItem } from "../lib/published-item";
import {
  buildSnapshots,
  normalizePoolMode,
  poolDescriptionFromRow,
  poolLabelFromRow,
  type KnownPool,
  type SnapshotTarget,
} from "../lib/pool-snapshot";
import { getPool, query, closePool } from "./cms/db.js";
// r2-client is plain ESM JS shared with the other ops scripts.
// @ts-expect-error - no types for the .mjs helper; shapes are documented inline.
import { createR2Client, loadR2Config } from "./r2-client.mjs";

type Args = { pageSize: number; catalogVersion: number; out?: string; dryRun: boolean };

function parseArgs(argv: string[]): Args {
  const args: Args = { pageSize: 20, catalogVersion: 1, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--dry-run") args.dryRun = true;
    else if (token === "--page-size") args.pageSize = Number.parseInt(argv[++i], 10);
    else if (token === "--catalog-version") args.catalogVersion = Number.parseInt(argv[++i], 10);
    else if (token === "--out") args.out = argv[++i];
  }
  if (!Number.isFinite(args.pageSize) || args.pageSize < 1) {
    throw new Error("--page-size must be a positive integer");
  }
  return args;
}

async function loadTargets(pageSize: number, catalogVersion: number): Promise<SnapshotTarget[]> {
  getPool();
  const items = await query<Record<string, unknown>>(
    `${FEED_ITEM_SELECT}
      WHERE fi.status = 'published' AND fi.published_seq IS NOT NULL
      ORDER BY fi.published_seq ASC`,
  );
  const pools = await query<{
    visibility: "public" | "private";
    owner_id: string | null;
    slug: string;
    label: string;
    description: string | null;
    i18n: unknown;
    mode: string | null;
  }>("SELECT visibility, owner_id, slug, label, description, i18n, mode FROM pools ORDER BY slug");
  const known: KnownPool[] = pools.rows.map((row) => ({
    visibility: row.visibility,
    ownerId: row.owner_id,
    slug: row.slug,
    label: poolLabelFromRow(row),
    description: poolDescriptionFromRow(row),
    mode: normalizePoolMode(row.mode),
  }));
  return buildSnapshots({
    items: items.rows.map((row) => toPublishableItem(row)),
    pools: known,
    pageSize,
    catalogVersion,
    generatedAt: new Date().toISOString(),
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const targets = await loadTargets(args.pageSize, args.catalogVersion);
  const files = targets.flatMap((target) => target.files.map((file) => ({ ...file, bucket: target.bucket })));
  console.log(`files=${files.length} buckets=${targets.map((target) => target.bucket).join(",") || "none"}`);

  if (args.dryRun) {
    for (const file of files) console.log(`[dry-run] ${file.bucket} ${file.key} (${file.body.length}B)`);
    return;
  }

  if (args.out) {
    for (const file of files) {
      const path = join(args.out, file.bucket, file.key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, file.body);
      console.log(`wrote ${path} (${file.body.length}B)`);
    }
    return;
  }

  const config = loadR2Config();
  const client = createR2Client(config);
  for (const file of files) {
    const bucket = file.bucket === "private" ? config.privateBucket : config.mediaBucket;
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: file.key,
        Body: file.body,
        ContentType: "application/json",
        CacheControl: file.cacheControl,
      }),
    );
    console.log(`PUT ${file.bucket} ${file.key} (${file.body.length}B)`);
  }

  for (const target of targets) {
    const latest = target.files.find((file) => file.key.endsWith("/all/latest.json") || file.key === "feed/latest.json");
    const summary = latest ? (JSON.parse(latest.body) as { count: number; maxSeq: number }) : { count: 0, maxSeq: 0 };
    await query(
      `INSERT INTO publish_snapshots (catalog_version, page_count, item_count, max_seq, storage_prefix, visibility)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [
        args.catalogVersion,
        target.files.filter((file) => file.key.includes("/page-")).length,
        summary.count,
        summary.maxSeq,
        target.bucket === "private" ? "users" : "feed/public",
        target.bucket === "private" ? "private" : "public",
      ],
    );
  }
  console.log("Published pool snapshots (latest pointers written with their pages).");
}

main()
  .then(closePool)
  .catch(async (err) => {
    console.error(`publish-feed failed: ${err instanceof Error ? err.message : err}`);
    await closePool();
    process.exit(1);
  });
