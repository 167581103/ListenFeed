import { normalizeLocalizedTerms, normalizeLocalizedText, type LocalizedIssue } from "./i18n";
import { validateLevel, validateTemplateData, type FieldError, type TemplateId } from "./template-schemas";
import type { TranscriptLine } from "./feed-types";

export const AUDIO_BYTE_LIMIT = 25 * 1024 * 1024;
export const JSON_BYTE_LIMIT = 256 * 1024;
export const TOKEN_PREFIX = "lf_tok_";
export const SESSION_PREFIX = "lf_ses_";

export const SCOPES = ["private:read", "private:write", "public:write", "public:publish"] as const;
export type Scope = (typeof SCOPES)[number];
export type Visibility = "public" | "private";

export type ContractError = {
  code: string;
  message: string;
  retryable: boolean;
  details?: unknown;
};

export type ParsedTool =
  | { name: "list_pools"; visibility?: Visibility }
  | {
      name: "create_pool";
      visibility: Visibility;
      slug: string;
      label: string;
      description?: string;
    }
  | {
      name: "create_audio_upload";
      visibility: Visibility;
      sha256: string;
      hash16: string;
      mimeType: string;
      byteSize: number;
      durationMs: number;
      format: "mp3" | "webm";
    }
  | {
      name: "upsert_card";
      externalId: string;
      visibility: Visibility;
      tags: string[];
      templateId: TemplateId;
      templateVersion: 1;
      audioAssetId: string;
      data: Record<string, unknown>;
      transcript: TranscriptLine[];
      features: { language?: string; level?: string; proficiency?: string };
      source?: { kind: string; agent?: string; url?: string };
      autoPublish: boolean;
      createMissingTags: boolean;
    }
  | { name: "publish_pool"; visibility: Visibility; tags?: string[] }
  | { name: "archive_card"; externalId: string; visibility: Visibility; autoPublish: boolean };

const SLUG = /^[a-z0-9][a-z0-9-]{0,47}$/;
const EXTERNAL_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseToolCall(name: string, raw: unknown): { ok: true; tool: ParsedTool } | { ok: false; error: ContractError } {
  const args = asObject(raw) ?? {};
  switch (name) {
    case "list_pools": {
      const visibility = optionalVisibility(args.visibility);
      if (!visibility.ok) return fail("INVALID_INPUT", "visibility must be public or private");
      return { ok: true, tool: { name, visibility: visibility.value } };
    }
    case "create_pool":
      return parseCreatePool(args);
    case "create_audio_upload":
      return parseAudioUpload(args);
    case "upsert_card":
      return parseUpsert(args);
    case "publish_pool":
      return parsePublish(args);
    case "archive_card":
      return parseArchive(args);
    default:
      return fail("UNKNOWN_TOOL", `Unknown tool "${name}"`);
  }
}

export function toolCatalog(): unknown[] {
  return [
    {
      name: "list_pools",
      description: "List snapshot pools the token can use.",
      inputSchema: {
        type: "object",
        properties: { visibility: { type: "string", enum: ["public", "private"] } },
      },
    },
    {
      name: "create_pool",
      description: "Create a tag pool. The same slug returns the existing pool.",
      inputSchema: {
        type: "object",
        required: ["visibility", "slug", "label"],
        properties: {
          visibility: { type: "string", enum: ["public", "private"] },
          slug: { type: "string" },
          label: { type: "string" },
          description: { type: "string" },
        },
      },
    },
    {
      name: "create_audio_upload",
      description: "Reserve an audio object and return a presigned PUT URL. Do not send audio bytes over MCP.",
      inputSchema: {
        type: "object",
        required: ["visibility", "sha256", "mimeType", "byteSize", "durationMs", "format"],
        properties: {
          visibility: { type: "string", enum: ["public", "private"] },
          sha256: { type: "string" },
          mimeType: { type: "string" },
          byteSize: { type: "integer" },
          durationMs: { type: "integer" },
          format: { type: "string", enum: ["mp3", "webm"] },
        },
      },
    },
    {
      name: "upsert_card",
      description: "Write one card for an external id, after its audio is in R2. For composite@1, provide learner-facing text fields (title, summary, notes, prompt, option labels, transcript speaker/translation/terms) as locale maps keyed by en, zh-CN, and ja (including en).",
      inputSchema: { type: "object" },
    },
    {
      name: "publish_pool",
      description: "Rebuild snapshot JSON for a visibility, optionally limited to tags.",
      inputSchema: { type: "object" },
    },
    {
      name: "archive_card",
      description: "Remove a card from its snapshot pools.",
      inputSchema: { type: "object" },
    },
  ];
}

function parseCreatePool(args: Record<string, unknown>): { ok: true; tool: ParsedTool } | { ok: false; error: ContractError } {
  const visibility = requiredVisibility(args.visibility);
  if (!visibility) return fail("INVALID_INPUT", "visibility must be public or private");
  if (typeof args.slug !== "string" || !SLUG.test(args.slug)) {
    return fail("INVALID_INPUT", "slug must match ^[a-z0-9][a-z0-9-]{0,47}$");
  }
  if (typeof args.label !== "string" || args.label.trim() === "" || args.label.length > 80) {
    return fail("INVALID_INPUT", "label must be 1–80 characters");
  }
  if (args.description != null && (typeof args.description !== "string" || args.description.length > 280)) {
    return fail("INVALID_INPUT", "description must be a string up to 280 characters");
  }
  return {
    ok: true,
    tool: {
      name: "create_pool",
      visibility,
      slug: args.slug,
      label: args.label.trim(),
      description: typeof args.description === "string" ? args.description : undefined,
    },
  };
}

function parseAudioUpload(args: Record<string, unknown>): { ok: true; tool: ParsedTool } | { ok: false; error: ContractError } {
  const visibility = requiredVisibility(args.visibility);
  if (!visibility) return fail("INVALID_INPUT", "visibility must be public or private");
  if (typeof args.sha256 !== "string" || !SHA256.test(args.sha256)) {
    return fail("INVALID_INPUT", "sha256 must be 64 lowercase hex characters");
  }
  if (args.format !== "mp3" && args.format !== "webm") return fail("INVALID_INPUT", "format must be mp3 or webm");
  const mimeType = args.format === "mp3" ? "audio/mpeg" : "audio/webm";
  if (args.mimeType !== mimeType) return fail("INVALID_INPUT", `mimeType for ${args.format} must be ${mimeType}`);
  if (!Number.isInteger(args.byteSize) || (args.byteSize as number) <= 0 || (args.byteSize as number) > AUDIO_BYTE_LIMIT) {
    return fail("PAYLOAD_TOO_LARGE", "byteSize must be a positive integer up to 25 MB", false);
  }
  if (!Number.isInteger(args.durationMs) || (args.durationMs as number) <= 0 || (args.durationMs as number) > 3 * 60 * 60 * 1000) {
    return fail("INVALID_INPUT", "durationMs must be a positive integer up to 3 hours");
  }
  return {
    ok: true,
    tool: {
      name: "create_audio_upload",
      visibility,
      sha256: args.sha256,
      hash16: args.sha256.slice(0, 16),
      mimeType,
      byteSize: args.byteSize as number,
      durationMs: args.durationMs as number,
      format: args.format,
    },
  };
}

function parseUpsert(args: Record<string, unknown>): { ok: true; tool: ParsedTool } | { ok: false; error: ContractError } {
  const visibility = requiredVisibility(args.visibility);
  if (!visibility) return fail("INVALID_INPUT", "visibility must be public or private");
  if (typeof args.externalId !== "string" || !EXTERNAL_ID.test(args.externalId)) {
    return fail("INVALID_INPUT", "externalId must be 1–120 letters, numbers, or . _ : -");
  }
  if (typeof args.audioAssetId !== "string" || !UUID.test(args.audioAssetId)) {
    return fail("INVALID_INPUT", "audioAssetId must be a uuid");
  }
  if (typeof args.templateId !== "string" || typeof args.templateVersion !== "number") {
    return fail("INVALID_TEMPLATE_DATA", "templateId and templateVersion are required");
  }
  const schema = validateTemplateData(args.templateId, args.templateVersion, args.data);
  if (!schema.ok) return fail("INVALID_TEMPLATE_DATA", "card data does not match the template", false, schema.errors);
  const jsonSize = new TextEncoder().encode(JSON.stringify({ data: args.data, transcript: args.transcript ?? [] })).byteLength;
  if (jsonSize > JSON_BYTE_LIMIT) return fail("PAYLOAD_TOO_LARGE", "card JSON exceeds 256 KB");
  const tags = parseTags(args.tags);
  if (!tags.ok) return tags;
  const transcript = parseTranscript(args.transcript);
  if (!transcript.ok) return transcript;
  if (args.templateId === "composite") {
    const details = compositeEvidenceErrors(schema.data, transcript.lines.length);
    if (details.length > 0) return fail("INVALID_TEMPLATE_DATA", "card data does not match the template", false, details);
  }
  const levelError = validateLevel(asObject(args.features)?.level);
  if (levelError) return fail("INVALID_INPUT", levelError);
  const features = asObject(args.features) ?? {};
  if (features.language != null && typeof features.language !== "string") return fail("INVALID_INPUT", "features.language must be a string");
  if (features.proficiency != null && typeof features.proficiency !== "string") {
    return fail("INVALID_INPUT", "features.proficiency must be a string");
  }
  const source = parseSource(args.source);
  if (!source.ok) return source;
  return {
    ok: true,
    tool: {
      name: "upsert_card",
      externalId: args.externalId,
      visibility,
      tags: tags.tags,
      templateId: args.templateId as TemplateId,
      templateVersion: 1,
      audioAssetId: args.audioAssetId,
      data: schema.data,
      transcript: transcript.lines,
      features: {
        language: typeof features.language === "string" ? features.language : undefined,
        level: typeof features.level === "string" ? features.level : undefined,
        proficiency: typeof features.proficiency === "string" ? features.proficiency : undefined,
      },
      source: source.source,
      autoPublish: args.autoPublish !== false,
      createMissingTags: args.createMissingTags === true,
    },
  };
}

function compositeEvidenceErrors(data: Record<string, unknown>, transcriptLength: number): FieldError[] {
  if (!Array.isArray(data.tasks)) return [];
  const errors: FieldError[] = [];
  for (const [index, task] of data.tasks.entries()) {
    if (!task || typeof task !== "object") continue;
    const value = (task as Record<string, unknown>).evidenceSentenceIndex;
    if (typeof value !== "number" || value < transcriptLength) continue;
    errors.push({
      path: `data.tasks.${index}.evidenceSentenceIndex`,
      message: `evidenceSentenceIndex must be less than transcript length (${transcriptLength})`,
    });
  }
  return errors;
}

function parsePublish(args: Record<string, unknown>): { ok: true; tool: ParsedTool } | { ok: false; error: ContractError } {
  const visibility = requiredVisibility(args.visibility);
  if (!visibility) return fail("INVALID_INPUT", "visibility must be public or private");
  if (args.tags == null) return { ok: true, tool: { name: "publish_pool", visibility } };
  const tags = parseTags(args.tags);
  if (!tags.ok) return tags;
  return { ok: true, tool: { name: "publish_pool", visibility, tags: tags.tags } };
}

function parseArchive(args: Record<string, unknown>): { ok: true; tool: ParsedTool } | { ok: false; error: ContractError } {
  const visibility = requiredVisibility(args.visibility);
  if (!visibility) return fail("INVALID_INPUT", "visibility must be public or private");
  if (typeof args.externalId !== "string" || !EXTERNAL_ID.test(args.externalId)) {
    return fail("INVALID_INPUT", "externalId must be 1–120 letters, numbers, or . _ : -");
  }
  return {
    ok: true,
    tool: {
      name: "archive_card",
      externalId: args.externalId,
      visibility,
      autoPublish: args.autoPublish !== false,
    },
  };
}

function parseTags(value: unknown): { ok: true; tags: string[] } | { ok: false; error: ContractError } {
  if (!Array.isArray(value)) return fail("INVALID_INPUT", "tags must be an array of slugs");
  if (value.some((tag) => typeof tag !== "string" || !SLUG.test(tag))) {
    return fail("INVALID_INPUT", "every tag must be a pool slug");
  }
  return { ok: true, tags: [...new Set(value as string[])] };
}

function parseTranscript(
  value: unknown,
): { ok: true; lines: TranscriptLine[] } | { ok: false; error: ContractError } {
  if (value == null) return { ok: true, lines: [] };
  if (!Array.isArray(value)) return fail("INVALID_INPUT", "transcript must be an array");
  const lines: TranscriptLine[] = [];
  for (const [index, line] of value.entries()) {
    if (!line || typeof line !== "object") return fail("INVALID_INPUT", `transcript line ${index} must be an object`);
    const row = line as Record<string, unknown>;
    if (typeof row.line !== "string" || row.line === "") {
      return fail("INVALID_INPUT", `transcript line ${index} needs speaker and line`);
    }
    const speakerIssues: LocalizedIssue[] = [];
    const speaker = normalizeLocalizedText(row.speaker, `transcript.${index}.speaker`, speakerIssues, {
      required: false,
      allowEmptyString: true,
    });
    if (row.speaker == null || speaker === null || speakerIssues.length > 0) {
      return fail("INVALID_INPUT", speakerIssues[0]?.message ?? `transcript line ${index} needs speaker and line`, false, speakerIssues.length > 0 ? speakerIssues : undefined);
    }
    const translationIssues: LocalizedIssue[] = [];
    const translation = normalizeLocalizedText(row.translation, `transcript.${index}.translation`, translationIssues, {
      required: false,
      allowEmptyString: true,
    });
    if (translation === null || translationIssues.length > 0) {
      return fail("INVALID_INPUT", translationIssues[0]?.message ?? `transcript line ${index} translation must be a string or locale map`, false, translationIssues);
    }
    const termIssues: LocalizedIssue[] = [];
    const terms = normalizeLocalizedTerms(row.terms, `transcript.${index}.terms`, termIssues);
    if (!terms || termIssues.length > 0) {
      return fail("INVALID_INPUT", termIssues[0]?.message ?? `transcript line ${index} terms must be non-empty strings`, false, termIssues);
    }
    const hasStart = row.startMs != null;
    const hasEnd = row.endMs != null;
    if (hasStart !== hasEnd) return fail("INVALID_INPUT", `transcript line ${index} must provide both startMs and endMs`);
    if (
      hasStart &&
      (!Number.isInteger(row.startMs) || !Number.isInteger(row.endMs) || (row.startMs as number) < 0 || (row.endMs as number) <= (row.startMs as number))
    ) {
      return fail("INVALID_INPUT", `transcript line ${index} has invalid timing`);
    }
    lines.push({
      speaker: speaker ?? "",
      line: row.line,
      translation: translation ?? undefined,
      terms,
      startMs: hasStart ? (row.startMs as number) : undefined,
      endMs: hasEnd ? (row.endMs as number) : undefined,
    });
  }
  return { ok: true, lines };
}

function parseSource(
  value: unknown,
): { ok: true; source?: { kind: string; agent?: string; url?: string } } | { ok: false; error: ContractError } {
  if (value == null) return { ok: true };
  if (!value || typeof value !== "object") return fail("INVALID_INPUT", "source must be an object");
  const row = value as Record<string, unknown>;
  if (typeof row.kind !== "string" || row.kind === "" || row.kind.length > 40) {
    return fail("INVALID_INPUT", "source.kind is required");
  }
  if (row.agent != null && typeof row.agent !== "string") return fail("INVALID_INPUT", "source.agent must be a string");
  if (row.url != null && typeof row.url !== "string") return fail("INVALID_INPUT", "source.url must be a string");
  return {
    ok: true,
    source: {
      kind: row.kind,
      agent: typeof row.agent === "string" ? row.agent : undefined,
      url: typeof row.url === "string" ? row.url : undefined,
    },
  };
}

function optionalVisibility(value: unknown): { ok: true; value?: Visibility } | { ok: false } {
  if (value == null) return { ok: true };
  const visibility = requiredVisibility(value);
  return visibility ? { ok: true, value: visibility } : { ok: false };
}

function requiredVisibility(value: unknown): Visibility | null {
  return value === "public" || value === "private" ? value : null;
}

function asObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function fail(
  code: string,
  message: string,
  retryable = false,
  details?: FieldError[] | unknown,
): { ok: false; error: ContractError } {
  return { ok: false, error: { code, message, retryable, details } };
}
