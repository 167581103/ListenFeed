import {
  DEFAULT_LOCALE,
  isLocalizedMap,
  resolveLocalizedTerms,
  resolveLocalizedText,
  type LocalizedText,
} from "../../lib/i18n";
import { readSentenceChallenge } from "../../lib/feed-types";
import type { ParsedTool, Scope } from "../../lib/mcp-contract";
import { normalizePoolMode, poolDescriptionFromRow, poolLabelFromRow } from "../../lib/pool-snapshot";
import { transcriptLineI18n } from "../../lib/published-item";
import { allows, requireScope, type Actor } from "./auth";
import { bucketFor, bucketName, findAudio, objectKey, presignPut, requireUploaded } from "./audio";
import { one, rows, type Sql } from "./db";
import { ApiError } from "./errors";
import { deletePoolSnapshots, rebuildScope, relativePools, shortPrefix } from "./publish";
import { clearCardOccurrences, replaceCardOccurrences, syncUpsertGlossary } from "./vocab";

type UploadTool = Extract<ParsedTool, { name: "create_audio_upload" }>;
type UpsertTool = Extract<ParsedTool, { name: "upsert_card" }>;
type PoolTool = Extract<ParsedTool, { name: "create_pool" }>;
type UpdatePoolTool = Extract<ParsedTool, { name: "update_pool" }>;
type DeletePoolTool = Extract<ParsedTool, { name: "delete_pool" }>;

export async function listPools(sql: Sql, actor: Actor, visibility?: "public" | "private") {
  const listed = await rows(
    sql,
    `SELECT visibility, slug, label, description, i18n, mode,
            (SELECT count(*)::int FROM feed_item_pools fip
               JOIN feed_items fi ON fi.id = fip.feed_item_id
              WHERE fip.pool_id = pools.id AND fi.status = 'published') AS count
       FROM pools
      WHERE ($1::text IS NULL OR visibility = $1)
        AND (visibility = 'public' OR owner_id = $2)
      ORDER BY visibility, slug`,
    [visibility ?? null, actor.id],
  );
  return {
    pools: listed.map((row) => ({
      visibility: row.visibility,
      slug: row.slug,
      label: poolLabelFromRow(row),
      description: poolDescriptionFromRow(row),
      mode: normalizePoolMode(row.mode),
      count: Number(row.count ?? 0),
    })),
  };
}

export async function createPool(env: Env, sql: Sql, actor: Actor, tool: PoolTool) {
  if (tool.visibility === "private") requireScope(actor, "private:write");
  else requireScope(actor, "public:publish");
  const ownerId = tool.visibility === "private" ? actor.id : null;
  const existing = await findPool(sql, tool.visibility, ownerId, tool.slug);
  if (existing) {
    return {
      poolId: String(existing.id),
      visibility: tool.visibility,
      slug: tool.slug,
      label: poolLabelFromRow(existing),
      description: poolDescriptionFromRow(existing),
      mode: normalizePoolMode(existing.mode),
      created: false,
    };
  }
  const stored = serializePoolMeta(tool.label, tool.description ?? null);
  const mode = tool.mode ?? "recommended";
  try {
    const created = await one(
      sql,
      `INSERT INTO pools (visibility, owner_id, slug, label, description, i18n, mode)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
       RETURNING id, label, description, i18n, mode`,
      [tool.visibility, ownerId, tool.slug, stored.label, stored.description, stored.i18nJson, mode],
    );
    await rebuildScope(env, sql, { visibility: tool.visibility, ownerId });
    return {
      poolId: String(created?.id),
      visibility: tool.visibility,
      slug: tool.slug,
      label: created ? poolLabelFromRow(created) : tool.label,
      description: created ? poolDescriptionFromRow(created) : tool.description ?? null,
      mode: normalizePoolMode(created?.mode ?? mode),
      created: true,
    };
  } catch (error) {
    if (!isUnique(error)) throw error;
    const again = await findPool(sql, tool.visibility, ownerId, tool.slug);
    if (!again) throw error;
    return {
      poolId: String(again.id),
      visibility: tool.visibility,
      slug: tool.slug,
      label: poolLabelFromRow(again),
      description: poolDescriptionFromRow(again),
      mode: normalizePoolMode(again.mode),
      created: false,
    };
  }
}

export async function updatePool(env: Env, sql: Sql, actor: Actor, tool: UpdatePoolTool) {
  if (tool.visibility === "private") requireScope(actor, "private:write");
  else requireScope(actor, "public:publish");
  const ownerId = tool.visibility === "private" ? actor.id : null;
  const existing = await findPool(sql, tool.visibility, ownerId, tool.slug);
  if (!existing) throw new ApiError(404, "NOT_FOUND", `Pool "${tool.slug}" not found`);

  const nextLabel: LocalizedText = tool.label !== undefined ? tool.label : poolLabelFromRow(existing);
  const nextDescription: LocalizedText | null =
    tool.description !== undefined ? tool.description : poolDescriptionFromRow(existing);
  const nextMode = tool.mode ?? normalizePoolMode(existing.mode);
  const stored = serializePoolMeta(nextLabel, nextDescription);

  const updated = await one(
    sql,
    `UPDATE pools
        SET label = $2,
            description = $3,
            i18n = $4::jsonb,
            mode = $5
      WHERE id = $1
      RETURNING id, label, description, i18n, mode`,
    [existing.id, stored.label, stored.description, stored.i18nJson, nextMode],
  );
  await rebuildScope(env, sql, { visibility: tool.visibility, ownerId });
  return {
    poolId: String(updated?.id ?? existing.id),
    visibility: tool.visibility,
    slug: tool.slug,
    label: updated ? poolLabelFromRow(updated) : nextLabel,
    description: updated ? poolDescriptionFromRow(updated) : nextDescription,
    mode: normalizePoolMode(updated?.mode ?? nextMode),
  };
}

export async function deletePool(env: Env, sql: Sql, actor: Actor, tool: DeletePoolTool) {
  if (tool.visibility === "private") requireScope(actor, "private:write");
  else requireScope(actor, "public:publish");
  const ownerId = tool.visibility === "private" ? actor.id : null;
  const existing = await findPool(sql, tool.visibility, ownerId, tool.slug);
  if (!existing) throw new ApiError(404, "NOT_FOUND", `Pool "${tool.slug}" not found`);

  const blocking = await rows(
    sql,
    `SELECT fi.external_id, fi.status
       FROM feed_item_pools fip
       JOIN feed_items fi ON fi.id = fip.feed_item_id
      WHERE fip.pool_id = $1
        AND fi.status <> 'archived'
      ORDER BY fi.created_at DESC`,
    [existing.id],
  );
  if (blocking.length > 0) {
    throw new ApiError(
      409,
      "POOL_NOT_EMPTY",
      "Archive all cards in this pool before deleting it",
      {
        activeCount: blocking.length,
        blockingExternalIds: blocking
          .slice(0, 20)
          .map((row) => (typeof row.external_id === "string" ? row.external_id : null))
          .filter((id): id is string => id !== null),
      },
    );
  }

  await sql.query("DELETE FROM pools WHERE id = $1", [existing.id]);
  await deletePoolSnapshots(env, { visibility: tool.visibility, ownerId }, tool.slug);
  await rebuildScope(env, sql, { visibility: tool.visibility, ownerId });
  return {
    deleted: true,
    visibility: tool.visibility,
    slug: tool.slug,
  };
}

export async function createAudioUpload(env: Env, sql: Sql, actor: Actor, tool: UploadTool) {
  requireScope(actor, tool.visibility === "private" ? "private:write" : "public:write");
  const ownerId = tool.visibility === "private" ? actor.id : null;
  const existing = await one(
    sql,
    `SELECT id, byte_size, upload_status FROM audio_assets
      WHERE content_hash = $1 AND visibility = $2 AND owner_id IS NOT DISTINCT FROM $3::uuid`,
    [tool.hash16, tool.visibility, ownerId],
  );

  if (tool.format === "webm") {
    if (!existing) throw new ApiError(409, "AUDIO_NOT_UPLOADED", "Upload the mp3 track before the webm track");
    const upload = await presignPut(
      env,
      bucketName(env, tool.visibility),
      objectKey(tool.visibility, ownerId, tool.hash16, "webm"),
      tool.mimeType,
    );
    return { audioAssetId: String(existing.id), alreadyExists: false, upload };
  }

  const key = objectKey(tool.visibility, ownerId, tool.hash16, "mp3");
  if (existing && Number(existing.byte_size) === tool.byteSize) {
    const head = await bucketFor(env, tool.visibility).head(key);
    if (head && head.size === tool.byteSize) {
      if (existing.upload_status !== "ready") {
        await sql.query(`UPDATE audio_assets SET upload_status = 'ready', duration_ms = $2 WHERE id = $1`, [
          existing.id,
          tool.durationMs,
        ]);
      }
      return { audioAssetId: String(existing.id), alreadyExists: true, storageKey: `/${key}` };
    }
  }

  let audioAssetId = existing ? String(existing.id) : "";
  if (!existing) {
    const storageUrl = `/${key}`;
    const inserted = await one(
      sql,
      `INSERT INTO audio_assets
         (storage_key, public_url, mime_type, byte_size, duration_ms, content_hash, visibility, owner_id, upload_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending')
       RETURNING id`,
      [key, storageUrl, tool.mimeType, tool.byteSize, tool.durationMs, tool.hash16, tool.visibility, ownerId],
    );
    audioAssetId = String(inserted?.id);
  } else {
    await sql.query(
      `UPDATE audio_assets
          SET byte_size = $2, duration_ms = $3, upload_status = 'pending', mime_type = $4
        WHERE id = $1`,
      [existing.id, tool.byteSize, tool.durationMs, tool.mimeType],
    );
  }
  const upload = await presignPut(env, bucketName(env, tool.visibility), key, tool.mimeType);
  return { audioAssetId, alreadyExists: false, upload };
}

export async function upsertCard(env: Env, sql: Sql, actor: Actor, tool: UpsertTool) {
  const writeScope: Scope = tool.visibility === "private" ? "private:write" : "public:write";
  requireScope(actor, writeScope);
  const ownerId = tool.visibility === "private" ? actor.id : null;
  const canPublish = tool.visibility === "private" ? allows(actor, "private:write") : allows(actor, "public:publish");
  const publishNow = tool.autoPublish && canPublish;
  const audio = await findAudio(sql, tool.audioAssetId);
  if (!audio) throw new ApiError(409, "AUDIO_NOT_UPLOADED", "audioAssetId does not exist");
  if (audio.visibility !== tool.visibility || String(audio.owner_id ?? "") !== String(ownerId ?? "")) {
    throw new ApiError(403, "FORBIDDEN_SCOPE", "Audio belongs to a different pool");
  }
  const mp3Key = objectKey(tool.visibility, ownerId, String(audio.content_hash), "mp3");
  await requireUploaded(bucketFor(env, tool.visibility), mp3Key, Number(audio.byte_size));
  const webmKey = objectKey(tool.visibility, ownerId, String(audio.content_hash), "webm");
  const webm = await bucketFor(env, tool.visibility).head(webmKey);
  await sql.query(
    `UPDATE audio_assets SET upload_status = 'ready', webm_byte_size = $2 WHERE id = $1`,
    [audio.id, webm && webm.size > 0 ? webm.size : null],
  );

  const poolIds = await resolvePools(sql, tool, ownerId);
  const { tool: syncedTool, stats: vocabStats } = await syncUpsertGlossary(sql, ownerId, tool);
  const status = publishNow ? "published" : "reviewing";
  const saved = await writeCard(sql, actor.id, ownerId, syncedTool, String(audio.id), status);
  await replaceChildren(sql, saved.id, syncedTool, poolIds);
  const { count: occurrenceCount } = await replaceCardOccurrences(sql, saved.id, ownerId, syncedTool);
  let publishedPools: string[] = [];
  if (publishNow) {
    const rebuilt = await rebuildScope(env, sql, { visibility: syncedTool.visibility, ownerId });
    publishedPools = relativePools(rebuilt, syncedTool.tags);
  }
  return {
    cardId: saved.id,
    externalId: syncedTool.externalId,
    seq: saved.seq,
    version: saved.version,
    status,
    publishedPools,
    ...(vocabStats ? { vocab: { ...vocabStats, occurrences: occurrenceCount } } : {}),
  };
}

export async function getCard(
  sql: Sql,
  actor: Actor,
  externalId: string,
  visibility: "public" | "private",
) {
  if (visibility === "private") requireScope(actor, "private:read");
  const ownerId = visibility === "private" ? actor.id : null;
  const row = await one(
    sql,
    `SELECT fi.id, fi.external_id, fi.visibility, fi.status, fi.published_seq, fi.content_version,
            fi.audio_asset_id, fi.template_id, fi.template_version, fi.card_data, fi.glossary,
            fi.language, fi.level, fi.proficiency, fi.source_kind, fi.source_meta,
            (SELECT json_agg(json_build_object(
                'speaker', t.speaker_label,
                'line', t.line,
                'translation', t.translation,
                'terms', t.terms,
                'tokens', t.tokens,
                'i18n', t.i18n,
                'startMs', t.start_ms,
                'endMs', t.end_ms
              ) ORDER BY t.position)
               FROM transcript_lines t WHERE t.feed_item_id = fi.id) AS transcript,
            COALESCE((
              SELECT json_agg(p.slug ORDER BY p.slug)
                FROM feed_item_pools fip
                JOIN pools p ON p.id = fip.pool_id
               WHERE fip.feed_item_id = fi.id
            ), '[]'::json) AS tags
       FROM feed_items fi
      WHERE fi.external_id = $1
        AND fi.visibility = $2
        AND fi.owner_id IS NOT DISTINCT FROM $3::uuid`,
    [externalId, visibility, ownerId],
  );
  if (!row) throw new ApiError(404, "NOT_FOUND", "Card not found");
  const rawTranscript = Array.isArray(row.transcript) ? row.transcript : [];
  const transcript = rawTranscript.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const lineRow = entry as Record<string, unknown>;
    if (typeof lineRow.line !== "string") return [];
    const i18n =
      lineRow.i18n && typeof lineRow.i18n === "object" && !Array.isArray(lineRow.i18n)
        ? (lineRow.i18n as Record<string, unknown>)
        : null;
    const speaker = i18n?.speaker ?? lineRow.speaker ?? "";
    const translation = i18n?.translation ?? lineRow.translation ?? undefined;
    const terms = i18n?.terms ?? (Array.isArray(lineRow.terms) ? lineRow.terms : []);
    const challenge = readSentenceChallenge(i18n?.challenge, lineRow.line);
    return [
      {
        speaker,
        line: lineRow.line,
        ...(translation != null ? { translation } : {}),
        terms,
        ...(challenge ? { challenge } : {}),
        ...(Array.isArray(lineRow.tokens) && lineRow.tokens.length > 0 ? { tokens: lineRow.tokens } : {}),
        ...(typeof lineRow.startMs === "number" ? { startMs: lineRow.startMs } : {}),
        ...(typeof lineRow.endMs === "number" ? { endMs: lineRow.endMs } : {}),
      },
    ];
  });
  const sourceMeta =
    row.source_meta && typeof row.source_meta === "object" && !Array.isArray(row.source_meta)
      ? (row.source_meta as Record<string, unknown>)
      : null;
  const source =
    typeof row.source_kind === "string" && row.source_kind !== ""
      ? {
          kind: row.source_kind,
          ...(typeof sourceMeta?.agent === "string" ? { agent: sourceMeta.agent } : {}),
          ...(typeof sourceMeta?.url === "string" ? { url: sourceMeta.url } : {}),
        }
      : undefined;
  return {
    cardId: String(row.id),
    externalId: String(row.external_id),
    visibility: String(row.visibility),
    status: String(row.status),
    seq: row.published_seq == null ? null : Number(row.published_seq),
    version: Number(row.content_version ?? 1),
    tags: Array.isArray(row.tags) ? row.tags.filter((tag): tag is string => typeof tag === "string") : [],
    templateId: typeof row.template_id === "string" ? row.template_id : null,
    templateVersion: row.template_version == null ? null : Number(row.template_version),
    audioAssetId: String(row.audio_asset_id),
    data: row.card_data ?? null,
    transcript,
    ...(row.glossary && typeof row.glossary === "object" ? { glossary: row.glossary } : {}),
    features: {
      ...(typeof row.language === "string" ? { language: row.language } : {}),
      ...(typeof row.level === "string" ? { level: row.level } : {}),
      ...(typeof row.proficiency === "string" ? { proficiency: row.proficiency } : {}),
    },
    ...(source ? { source } : {}),
  };
}

export async function publishPool(env: Env, sql: Sql, actor: Actor, visibility: "public" | "private", tags?: string[]) {
  if (visibility === "private") requireScope(actor, "private:write");
  else requireScope(actor, "public:publish");
  const ownerId = visibility === "private" ? actor.id : null;
  await sql.query(
    `UPDATE feed_items fi
        SET status = 'published',
            published_seq = COALESCE(fi.published_seq, nextval('feed_publish_seq')),
            published_at = COALESCE(fi.published_at, now()),
            updated_at = now()
      WHERE fi.visibility = $1
        AND fi.owner_id IS NOT DISTINCT FROM $2::uuid
        AND fi.status = 'reviewing'
        AND (
          $3::text[] IS NULL
          OR EXISTS (
            SELECT 1 FROM feed_item_pools fip
              JOIN pools p ON p.id = fip.pool_id
             WHERE fip.feed_item_id = fi.id AND p.slug = ANY($3::text[])
          )
        )`,
    [visibility, ownerId, tags ?? null],
  );
  const rebuilt = await rebuildScope(env, sql, { visibility, ownerId });
  return {
    rebuilt: rebuilt.flatMap((entry) => {
      const prefix = shortPrefix(entry.prefix);
      if (!prefix) return [];
      if (tags && prefix !== "all" && !tags.some((tag) => prefix === `tags/${tag}`)) return [];
      return [{ prefix, count: entry.count, maxSeq: entry.maxSeq }];
    }),
  };
}

export async function archiveCard(
  env: Env,
  sql: Sql,
  actor: Actor,
  externalId: string,
  visibility: "public" | "private",
  autoPublish: boolean,
) {
  if (visibility === "private") requireScope(actor, "private:write");
  else requireScope(actor, "public:publish");
  const ownerId = visibility === "private" ? actor.id : null;
  const existing = await one(
    sql,
    `SELECT id FROM feed_items
      WHERE external_id = $1 AND visibility = $2 AND owner_id IS NOT DISTINCT FROM $3::uuid`,
    [externalId, visibility, ownerId],
  );
  if (!existing) throw new ApiError(404, "NOT_FOUND", "Card not found");
  const tags = await rows(
    sql,
    `SELECT p.slug FROM feed_item_pools fip JOIN pools p ON p.id = fip.pool_id WHERE fip.feed_item_id = $1`,
    [existing.id],
  );
  await sql.query("UPDATE feed_items SET status = 'archived', updated_at = now() WHERE id = $1", [existing.id]);
  await clearCardOccurrences(sql, String(existing.id));
  let rebuiltPools: string[] = [];
  if (autoPublish) {
    const rebuilt = await rebuildScope(env, sql, { visibility, ownerId });
    rebuiltPools = relativePools(rebuilt, tags.map((row) => String(row.slug)));
  }
  return { externalId, status: "archived", rebuiltPools };
}

async function writeCard(
  sql: Sql,
  actorId: string,
  ownerId: string | null,
  tool: UpsertTool,
  audioId: string,
  status: "published" | "reviewing",
): Promise<{ id: string; seq: number | null; version: number }> {
  const existing = await one(
    sql,
    `SELECT id, content_version FROM feed_items
      WHERE external_id = $1 AND visibility = $2 AND owner_id IS NOT DISTINCT FROM $3::uuid`,
    [tool.externalId, tool.visibility, ownerId],
  );
  const title = resolveLocalizedText(tool.data.title, DEFAULT_LOCALE) || tool.externalId;
  const notes = cardNotes(tool.data);
  const level = tool.features.level ?? "A1";
  const mode = cardLearningMode(tool);
  const sourceMeta = tool.source ? { agent: tool.source.agent ?? null, url: tool.source.url ?? null } : null;
  const glossaryJson = tool.glossary ? JSON.stringify(tool.glossary) : null;
  if (!existing) {
    const slug = tool.visibility === "private" ? `p:${actorId}:${tool.externalId}` : `pub:${tool.externalId}`;
    const inserted = await one(
      sql,
      `INSERT INTO feed_items (
         slug, external_id, title, eyebrow, level, question, explanation, audio_asset_id, status,
         learning_mode, language, proficiency, visibility, owner_id, template_id, template_version,
         card_data, glossary, source_kind, source_meta, content_version, published_seq, published_at
       ) VALUES (
         $1, $2, $3, $4, $5, $3, $6, $7, $8::feed_status,
         $9, $10, $11, $12, $13, $14, 1,
         $15::jsonb, $16::jsonb, $17, $18::jsonb, 1,
         CASE WHEN $8::feed_status = 'published'::feed_status THEN nextval('feed_publish_seq') ELSE NULL END,
         CASE WHEN $8::feed_status = 'published'::feed_status THEN now() ELSE NULL END
       )
       RETURNING id, published_seq, content_version`,
      [
        slug,
        tool.externalId,
        title,
        tool.templateId,
        level,
        notes,
        audioId,
        status,
        mode,
        tool.features.language ?? null,
        tool.features.proficiency ?? null,
        tool.visibility,
        ownerId,
        tool.templateId,
        JSON.stringify(tool.data),
        glossaryJson,
        tool.source?.kind ?? "agent",
        sourceMeta ? JSON.stringify(sourceMeta) : null,
      ],
    );
    return {
      id: String(inserted?.id),
      seq: inserted?.published_seq == null ? null : Number(inserted.published_seq),
      version: Number(inserted?.content_version ?? 1),
    };
  }
  const version = Number(existing.content_version) + 1;
  const updated = await one(
    sql,
    `UPDATE feed_items SET
       title = $2, eyebrow = $3, level = $4, question = $2, explanation = $5, audio_asset_id = $6,
       status = $7::feed_status, learning_mode = $8, language = $9, proficiency = $10, template_id = $11,
       template_version = 1, card_data = $12::jsonb, glossary = $13::jsonb, source_kind = $14, source_meta = $15::jsonb,
       content_version = $16, updated_at = now(),
       published_seq = CASE
         WHEN $7::feed_status = 'published'::feed_status THEN COALESCE(published_seq, nextval('feed_publish_seq'))
         ELSE published_seq END,
       published_at = CASE WHEN $7::feed_status = 'published'::feed_status THEN COALESCE(published_at, now()) ELSE published_at END
     WHERE id = $1
     RETURNING id, published_seq, content_version`,
    [
      existing.id,
      title,
      tool.templateId,
      level,
      notes,
      audioId,
      status,
      mode,
      tool.features.language ?? null,
      tool.features.proficiency ?? null,
      tool.templateId,
      JSON.stringify(tool.data),
      glossaryJson,
      tool.source?.kind ?? "agent",
      sourceMeta ? JSON.stringify(sourceMeta) : null,
      version,
    ],
  );
  return {
    id: String(updated?.id),
    seq: updated?.published_seq == null ? null : Number(updated.published_seq),
    version: Number(updated?.content_version ?? version),
  };
}

async function replaceChildren(sql: Sql, feedItemId: string, tool: UpsertTool, poolIds: string[]) {
  await sql.query("DELETE FROM feed_options WHERE feed_item_id = $1", [feedItemId]);
  await sql.query("DELETE FROM transcript_lines WHERE feed_item_id = $1", [feedItemId]);
  await sql.query("DELETE FROM feed_item_pools WHERE feed_item_id = $1", [feedItemId]);
  const options = Array.isArray(tool.data.options) ? tool.data.options : [];
  const letterIds = options.every((option) => {
    const id = (option as { id?: string }).id;
    return typeof id === "string" && /^[a-z]$/.test(id);
  });
  if (tool.templateId === "choice" && letterIds && options.length > 0) {
    const optValues: string[] = [];
    const optParams: unknown[] = [];
    let offset = 1;
    for (const [index, option] of options.entries()) {
      const row = option as { id: string; label: string };
      optValues.push(`($${offset}, $${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4})`);
      optParams.push(feedItemId, row.id, row.label, row.id === tool.data.answerId, index);
      offset += 5;
    }
    await sql.query(
      `INSERT INTO feed_options (feed_item_id, option_key, label, is_correct, position)
       VALUES ${optValues.join(", ")}`,
      optParams,
    );
  }
  if (tool.transcript.length > 0) {
    const lineValues: string[] = [];
    const lineParams: unknown[] = [];
    let offset = 1;
    for (const [index, line] of tool.transcript.entries()) {
      const i18nPayload = transcriptLineI18n(line);
      const i18nJson = i18nPayload ? JSON.stringify(i18nPayload) : null;
      const tokensJson = line.tokens && line.tokens.length > 0 ? JSON.stringify(line.tokens) : null;
      lineValues.push(
        `($${offset}, $${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6}::jsonb, $${offset + 7}::jsonb, $${offset + 8}, $${offset + 9}, $${offset + 10})`,
      );
      lineParams.push(
        feedItemId,
        `l${index}`,
        resolveLocalizedText(line.speaker, DEFAULT_LOCALE),
        line.line,
        line.translation == null ? null : resolveLocalizedText(line.translation, DEFAULT_LOCALE),
        resolveLocalizedTerms(line.terms, DEFAULT_LOCALE),
        tokensJson,
        i18nJson,
        index,
        line.startMs ?? null,
        line.endMs ?? null,
      );
      offset += 11;
    }
    await sql.query(
      `INSERT INTO transcript_lines
         (feed_item_id, speaker_key, speaker_label, line, translation, terms, tokens, i18n, position, start_ms, end_ms)
       VALUES ${lineValues.join(", ")}`,
      lineParams,
    );
  }
  if (poolIds.length > 0) {
    const poolValues: string[] = [];
    const poolParams: unknown[] = [];
    let offset = 1;
    for (const poolId of poolIds) {
      poolValues.push(`($${offset}, $${offset + 1})`);
      poolParams.push(feedItemId, poolId);
      offset += 2;
    }
    await sql.query(
      `INSERT INTO feed_item_pools (feed_item_id, pool_id) VALUES ${poolValues.join(", ")}`,
      poolParams,
    );
  }
}

async function resolvePools(sql: Sql, tool: UpsertTool, ownerId: string | null): Promise<string[]> {
  if (tool.tags.length === 0) return [];
  const found = await rows(
    sql,
    `SELECT id, slug FROM pools
      WHERE visibility = $1 AND owner_id IS NOT DISTINCT FROM $2::uuid AND slug = ANY($3::text[])`,
    [tool.visibility, ownerId, tool.tags],
  );
  const bySlug = new Map(found.map((row) => [String(row.slug), String(row.id)]));
  const missing = tool.tags.filter((tag) => !bySlug.has(tag));
  if (missing.length > 0 && !tool.createMissingTags) {
    throw new ApiError(404, "POOL_NOT_FOUND", "Create the missing tag with create_pool first", { missing });
  }
  for (const slug of missing) {
    const created = await one(
      sql,
      `INSERT INTO pools (visibility, owner_id, slug, label)
       VALUES ($1, $2, $3, $3)
       RETURNING id`,
      [tool.visibility, ownerId, slug],
    );
    if (created) bySlug.set(slug, String(created.id));
  }
  return tool.tags.map((tag) => bySlug.get(tag)).filter((id): id is string => Boolean(id));
}

async function findPool(sql: Sql, visibility: string, ownerId: string | null, slug: string) {
  return one(
    sql,
    `SELECT id, label, description, i18n, mode FROM pools
      WHERE visibility = $1 AND slug = $2 AND owner_id IS NOT DISTINCT FROM $3::uuid`,
    [visibility, slug, ownerId],
  );
}

function serializePoolMeta(
  label: LocalizedText,
  description: LocalizedText | null,
): { label: string; description: string | null; i18nJson: string | null } {
  const i18nPayload: Record<string, unknown> = {};
  if (isLocalizedMap(label)) i18nPayload.label = label;
  if (description !== null && isLocalizedMap(description)) i18nPayload.description = description;
  return {
    label: resolveLocalizedText(label, DEFAULT_LOCALE),
    description: description === null ? null : resolveLocalizedText(description, DEFAULT_LOCALE),
    i18nJson: Object.keys(i18nPayload).length > 0 ? JSON.stringify(i18nPayload) : null,
  };
}

function cardNotes(data: Record<string, unknown>): string {
  const direct = resolveLocalizedText(data.notes, DEFAULT_LOCALE);
  if (direct) return direct;
  const presentation = data.presentation;
  if (!presentation || typeof presentation !== "object" || Array.isArray(presentation)) return "";
  return resolveLocalizedText((presentation as Record<string, unknown>).notes, DEFAULT_LOCALE);
}

function cardLearningMode(tool: UpsertTool): "quiz" | "sentence-listening" {
  if (tool.templateId !== "composite") return "quiz";
  const tasks = tool.data.tasks;
  return Array.isArray(tasks) && tasks.length > 0 ? "quiz" : "sentence-listening";
}

function isUnique(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code: string }).code === "23505";
}
