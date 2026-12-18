import {
  readSentenceChallenge,
  type FeedItemFeatures,
  type LearningMode,
  type ListeningOption,
  type TranscriptLine,
} from "./feed-types";
import {
  DEFAULT_LOCALE,
  isLocalizedMap,
  resolveLocalizedText,
  type LocalizedTerms,
  type LocalizedText,
} from "./i18n";
import type { PublishableItem } from "./pool-snapshot";
import type { GlossaryMap, TextToken } from "./word-lookup";

export const FEED_ITEM_SELECT = `
SELECT fi.external_id AS id,
       fi.published_seq AS seq,
       fi.content_version AS version,
       fi.question,
       fi.explanation,
       aa.content_hash,
       aa.duration_ms,
       aa.webm_byte_size,
       fi.level,
       fi.language,
       fi.locale,
       fi.accent,
       fi.topic,
       fi.scenario,
       fi.format,
       fi.speech_rate,
       fi.quality_score,
       fi.freshness_score,
       fi.learning_mode,
       fi.proficiency,
       fi.visibility,
       fi.owner_id,
       fi.template_id,
       fi.template_version,
       fi.card_data,
       fi.glossary,
       fi.source_kind,
       fi.source_meta,
       (SELECT json_agg(json_build_object('id', o.option_key, 'label', o.label) ORDER BY o.position)
          FROM feed_options o WHERE o.feed_item_id = fi.id) AS options,
       (SELECT o.option_key FROM feed_options o
         WHERE o.feed_item_id = fi.id AND o.is_correct LIMIT 1) AS answer_id,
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
       ), '[]'::json) AS tag_slugs
  FROM feed_items fi
  JOIN audio_assets aa ON aa.id = fi.audio_asset_id
`;

export function toPublishableItem(row: Record<string, unknown>): PublishableItem {
  const visibility = row.visibility === "private" ? "private" : "public";
  const ownerId = typeof row.owner_id === "string" ? row.owner_id : null;
  const hash = String(row.content_hash);
  const learningMode = (row.learning_mode as LearningMode | null) ?? "quiz";
  const cardData = asRecord(row.card_data);
  const templateId = typeof row.template_id === "string" ? row.template_id : undefined;
  const webmSize = numberOrNull(row.webm_byte_size);
  const audioBase =
    visibility === "private" && ownerId ? `/users/${ownerId}/audio/${hash}` : `/audio/${hash}`;
  const includeWebm = visibility === "public" || (webmSize != null && webmSize > 0);
  const transcript = normalizeTranscriptRows(row.transcript);
  const options = (row.options as ListeningOption[] | null) ?? [];
  const cardTitle = resolveLocalizedText(cardData?.title, DEFAULT_LOCALE);
  const question = cardTitle !== "" ? cardTitle : String(row.question ?? "");
  const presentationNotes = presentationNotesFrom(cardData);
  const cardNotes = localizedTextOrUndefined(cardData?.notes);
  const notes: LocalizedText | undefined =
    cardNotes !== undefined
      ? cardNotes
      : presentationNotes !== undefined
        ? presentationNotes
        : learningMode === "sentence-listening" && typeof row.explanation === "string" && row.explanation !== ""
          ? row.explanation
          : undefined;

  const features: FeedItemFeatures = {
    level: stringOrUndefined(row.level),
    proficiency: stringOrUndefined(row.proficiency),
    language: stringOrUndefined(row.language),
    locale: stringOrUndefined(row.locale),
    accent: stringOrUndefined(row.accent),
    topic: stringOrUndefined(row.topic),
    scenario: stringOrUndefined(row.scenario),
    format: row.format === "dialogue" || row.format === "monologue" ? row.format : undefined,
    speechRate: numberOrNull(row.speech_rate) ?? undefined,
    qualityScore: numberOrNull(row.quality_score) ?? undefined,
    freshnessScore: numberOrNull(row.freshness_score) ?? undefined,
  };

  const sourceMeta = asRecord(row.source_meta);
  const source =
    typeof row.source_kind === "string" && row.source_kind !== ""
      ? {
          kind: row.source_kind,
          agent: typeof sourceMeta?.agent === "string" ? sourceMeta.agent : undefined,
          url: typeof sourceMeta?.url === "string" ? sourceMeta.url : undefined,
        }
      : undefined;

  const glossary = glossaryOrUndefined(row.glossary);
  return {
    id: String(row.id),
    seq: Number(row.seq),
    version: Number(row.version ?? 1),
    learningMode,
    question,
    notes,
    options: optionsFrom(cardData, options),
    answerId: answerFrom(cardData, stringOrUndefined(row.answer_id) ?? ""),
    transcript: transcriptFrom(cardData, transcript),
    durationMs: Number(row.duration_ms),
    audio: {
      mp3: `${audioBase}/speech.mp3`,
      ...(includeWebm ? { webm: `${audioBase}/speech.webm` } : {}),
    },
    features,
    visibility,
    tags: tagList(row.tag_slugs),
    templateId,
    templateVersion: numberOrNull(row.template_version) ?? undefined,
    data: cardData ?? undefined,
    ...(glossary ? { glossary } : {}),
    source,
    ownerId,
    tagSlugs: tagList(row.tag_slugs),
  };
}

function presentationNotesFrom(data: Record<string, unknown> | null): LocalizedText | undefined {
  const presentation = asRecord(data?.presentation);
  return localizedTextOrUndefined(presentation?.notes);
}

function localizedTextOrUndefined(value: unknown): LocalizedText | undefined {
  if (typeof value === "string") return value;
  if (isLocalizedMap(value)) return value as LocalizedText;
  return undefined;
}

function localizedTermsOrFallback(value: unknown, fallback: string[]): LocalizedTerms {
  if (isLocalizedMap(value)) return value as LocalizedTerms;
  if (Array.isArray(value)) return value.filter((term): term is string => typeof term === "string");
  return fallback;
}

function normalizeTranscriptRows(raw: unknown): TranscriptLine[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const row = entry as Record<string, unknown>;
    if (typeof row.line !== "string") return [];
    const i18n = asRecord(row.i18n);
    const speaker = localizedTextOrUndefined(i18n?.speaker) ?? localizedTextOrUndefined(row.speaker) ?? "";
    const translation = localizedTextOrUndefined(i18n?.translation) ?? localizedTextOrUndefined(row.translation);
    const baseTerms = Array.isArray(row.terms)
      ? row.terms.filter((term): term is string => typeof term === "string")
      : [];
    const terms = i18n?.terms !== undefined ? localizedTermsOrFallback(i18n.terms, baseTerms) : localizedTermsOrFallback(row.terms, baseTerms);
    const line: TranscriptLine = {
      speaker,
      line: row.line,
      terms,
    };
    if (translation !== undefined) line.translation = translation;
    if (Array.isArray(row.tokens) && row.tokens.length > 0) line.tokens = row.tokens as TextToken[];
    const challenge = readSentenceChallenge(i18n?.challenge, row.line);
    if (challenge) line.challenge = challenge;
    if (typeof row.startMs === "number") line.startMs = row.startMs;
    if (typeof row.endMs === "number") line.endMs = row.endMs;
    return [line];
  });
}

function glossaryOrUndefined(value: unknown): GlossaryMap | undefined {
  const record = asRecord(value);
  if (!record || Object.keys(record).length === 0) return undefined;
  return record as GlossaryMap;
}

function optionsFrom(data: Record<string, unknown> | null, fallback: ListeningOption[]): ListeningOption[] {
  if (!Array.isArray(data?.options)) return fallback;
  return data.options.flatMap((option) => {
    if (!option || typeof option !== "object") return [];
    const row = option as Record<string, unknown>;
    if (typeof row.id !== "string" || typeof row.label !== "string") return [];
    return [{ id: row.id, label: row.label }];
  });
}

function answerFrom(data: Record<string, unknown> | null, fallback: string): string {
  return typeof data?.answerId === "string" ? data.answerId : fallback;
}

function transcriptFrom(data: Record<string, unknown> | null, fallback: TranscriptLine[]): TranscriptLine[] {
  if (fallback.length > 0) return fallback;
  if (!Array.isArray(data?.blocks)) return [];
  return data.blocks.flatMap((block) => {
    if (!block || typeof block !== "object") return [];
    const row = block as Record<string, unknown>;
    if (typeof row.text !== "string") return [];
    return [
      {
        speaker: localizedTextOrUndefined(row.speaker) ?? "",
        line: row.text,
        translation: localizedTextOrUndefined(row.translation),
        terms: localizedTermsOrFallback(row.terms, []),
      },
    ];
  });
}

export function transcriptLineI18n(line: TranscriptLine): Record<string, unknown> | null {
  const i18nPayload: Record<string, unknown> = {};
  if (isLocalizedMap(line.speaker)) i18nPayload.speaker = line.speaker;
  if (line.translation != null && isLocalizedMap(line.translation)) i18nPayload.translation = line.translation;
  if (line.terms != null && isLocalizedMap(line.terms)) i18nPayload.terms = line.terms;
  if (line.challenge) i18nPayload.challenge = line.challenge;
  return Object.keys(i18nPayload).length > 0 ? i18nPayload : null;
}

function tagList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((tag): tag is string => typeof tag === "string");
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function numberOrNull(value: unknown): number | null {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
