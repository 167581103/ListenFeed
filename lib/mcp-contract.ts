import {
  DEFAULT_LOCALE,
  SUPPORTED_LOCALES,
  normalizeLocalizedTerms,
  normalizeLocalizedText,
  type LocalizedIssue,
  type LocalizedText,
} from "./i18n";
import { validateLevel, validateTemplateData, type FieldError, type TemplateId } from "./template-schemas";
import type { SentenceChallenge, TranscriptLine } from "./feed-types";
import { isPoolMode, POOL_MODES, type PoolMode } from "./pool-snapshot";
import {
  FORM_IDS,
  POS_CODES,
  isPosCode,
  normalizeGlossary,
  normalizeTokens,
  validateTokenGlossaryRefs,
  type GlossaryMap,
  type PosCode,
  type TextToken,
} from "./word-lookup";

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
      label: LocalizedText;
      description?: LocalizedText;
      mode?: PoolMode;
    }
  | {
      name: "update_pool";
      visibility: Visibility;
      slug: string;
      label?: LocalizedText;
      description?: LocalizedText | null;
      mode?: PoolMode;
    }
  | {
      name: "delete_pool";
      visibility: Visibility;
      slug: string;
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
      glossary?: GlossaryMap;
      features: { language?: string; level?: string; proficiency?: string };
      source?: { kind: string; agent?: string; url?: string };
      autoPublish: boolean;
      createMissingTags: boolean;
    }
  | { name: "get_card"; externalId: string; visibility: Visibility }
  | {
      name: "lookup_vocab";
      language: string;
      visibility?: Visibility;
      candidates: { text: string; reading?: string; pos?: PosCode }[];
    }
  | {
      name: "get_vocab_occurrences";
      vocabId?: string;
      key?: string;
      visibility?: Visibility;
      senseIndex?: number;
      limit?: number;
    }
  | {
      name: "revise_vocab_sense";
      vocabId: string;
      visibility: Visibility;
      senseIndex: number;
      spellings: string[];
    }
  | {
      name: "revise_vocab";
      vocabId: string;
      visibility: Visibility;
      lemma?: string;
      reading?: string;
      pos?: PosCode;
      homonymId?: number;
      externalRef?: string | null;
      sense?: {
        index: number;
        gloss?: Partial<Record<"en" | "zh-CN" | "ja", string>>;
        spellings?: string[];
      };
      forms?: { id: string; surface: string }[] | null;
    }
  | { name: "publish_pool"; visibility: Visibility; tags?: string[] }
  | { name: "archive_card"; externalId: string; visibility: Visibility; autoPublish: boolean };

const SLUG = /^[a-z0-9][a-z0-9-]{0,47}$/;
const EXTERNAL_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POOL_LABEL_MAX = 80;
const POOL_DESCRIPTION_MAX = 280;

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
    case "update_pool":
      return parseUpdatePool(args);
    case "delete_pool":
      return parseDeletePool(args);
    case "create_audio_upload":
      return parseAudioUpload(args);
    case "upsert_card":
      return parseUpsert(args);
    case "get_card":
      return parseGetCard(args);
    case "lookup_vocab":
      return parseLookupVocab(args);
    case "get_vocab_occurrences":
      return parseGetVocabOccurrences(args);
    case "revise_vocab_sense":
      return parseReviseVocabSense(args);
    case "revise_vocab":
      return parseReviseVocab(args);
    case "publish_pool":
      return parsePublish(args);
    case "archive_card":
      return parseArchive(args);
    default:
      return fail("UNKNOWN_TOOL", `Unknown tool "${name}"`);
  }
}

export function toolCatalog(): unknown[] {
  const localizedTextSchema = (maxLength?: number) => ({
    description: `Plain string or locale map keyed by ${SUPPORTED_LOCALES.join(", ")} (include "${DEFAULT_LOCALE}" as the default fallback).`,
    oneOf: [
      { type: "string", ...(maxLength ? { maxLength } : {}) },
      {
        type: "object",
        additionalProperties: false,
        properties: {
          en: { type: "string", ...(maxLength ? { maxLength } : {}) },
          "zh-CN": { type: "string", ...(maxLength ? { maxLength } : {}) },
          ja: { type: "string", ...(maxLength ? { maxLength } : {}) },
        },
      },
    ],
  });

  const glossarySenseSchema = () => ({
    type: "object",
    additionalProperties: false,
    required: ["spellings"],
    description:
      "Locale glosses for one sense. spellings lists the kana reading and any kanji this sense accepts. The kana reading is required. Each kanji is written by hand. An empty list is invalid.",
    properties: {
      en: { type: "string" },
      "zh-CN": { type: "string" },
      ja: { type: "string" },
      spellings: {
        type: "array",
        minItems: 1,
        maxItems: 8,
        items: { type: "string", minLength: 1, maxLength: 40 },
      },
    },
  });

  const localizedTermsSchema = {
    description: `Plain string array or locale map keyed by ${SUPPORTED_LOCALES.join(", ")}.`,
    oneOf: [
      { type: "array", items: { type: "string" } },
      {
        type: "object",
        additionalProperties: false,
        properties: {
          en: { type: "array", items: { type: "string" } },
          "zh-CN": { type: "array", items: { type: "string" } },
          ja: { type: "array", items: { type: "string" } },
        },
      },
    ],
  };

  return [
    {
      name: "list_pools",
      description: "List snapshot pools (channels) the token can use, including localized label and description.",
      inputSchema: {
        type: "object",
        properties: { visibility: { type: "string", enum: ["public", "private"] } },
      },
    },
    {
      name: "create_pool",
      description:
        "Create a channel (tag pool). The same slug returns the existing pool. Provide label and optional description as locale maps keyed by en, zh-CN, and ja (including en). mode defaults to recommended.",
      inputSchema: {
        type: "object",
        required: ["visibility", "slug", "label"],
        properties: {
          visibility: { type: "string", enum: ["public", "private"] },
          slug: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,47}$" },
          label: localizedTextSchema(POOL_LABEL_MAX),
          description: localizedTextSchema(POOL_DESCRIPTION_MAX),
          mode: { type: "string", enum: [...POOL_MODES] },
        },
      },
    },
    {
      name: "update_pool",
      description:
        "Rename a channel (tag pool), update its description, or change its mode, then rebuild snapshots. Provide at least one of label, description, or mode. label and description are plain strings or locale maps keyed by en, zh-CN, and ja (pass null for description to clear it).",
      inputSchema: {
        type: "object",
        required: ["visibility", "slug"],
        properties: {
          visibility: { type: "string", enum: ["public", "private"] },
          slug: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,47}$" },
          label: localizedTextSchema(POOL_LABEL_MAX),
          description: {
            oneOf: [{ type: "null" }, ...localizedTextSchema(POOL_DESCRIPTION_MAX).oneOf],
          },
          mode: { type: "string", enum: [...POOL_MODES] },
        },
      },
    },
    {
      name: "delete_pool",
      description:
        "Delete an empty channel (tag pool) and rebuild snapshots. Refused with POOL_NOT_EMPTY if any card in the pool is not archived; archive all cards first with archive_card.",
      inputSchema: {
        type: "object",
        required: ["visibility", "slug"],
        properties: {
          visibility: { type: "string", enum: ["public", "private"] },
          slug: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,47}$" },
        },
      },
    },
    {
      name: "create_audio_upload",
      description:
        "Reserve an mp3 or webm object and return a presigned PUT URL. PUT the bytes to upload.url and send every upload.headers field, including Content-Type and User-Agent ListenFeed/1.0. Send that same User-Agent on the MCP request. Call create_audio_upload again with the same arguments after the PUT: for mp3, alreadyExists is true when the object is in R2 and its size equals byteSize. Do not send audio bytes over MCP.",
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
      description:
        "Write one card for an external id, after its audio is in R2. Read listenfeed://templates for template schemas and i18n rules: for composite@1, provide learner-facing text fields (title, summary, notes, prompt, option labels, transcript speaker/translation/terms) as locale maps keyed by en, zh-CN, and ja (including en). Before minting new glossary entries, call lookup_vocab to reuse existing canonical vocabId, lemma, reading, pos, and senses ordering. Each sense has locale glosses and spellings. spellings lists the kana reading and any kanji this sense accepts. The kana reading is required, and each kanji is written by hand. Reusing an existing sense unions new spellings onto the stored list and does not remove one. Call revise_vocab_sense to replace a sense's spellings. A token with ref requires senseIndex, the index of the sense for this occurrence. token.reading is the hiragana or katakana pronunciation of that token in this sentence. Dictation accepts the token text, token.reading when set, and each spelling of the selected sense after formId or formChain.",
      inputSchema: {
        type: "object",
        required: ["externalId", "visibility", "tags", "templateId", "templateVersion", "audioAssetId", "data"],
        properties: {
          externalId: { type: "string" },
          visibility: { type: "string", enum: ["public", "private"] },
          tags: { type: "array", items: { type: "string" } },
          templateId: { type: "string", enum: ["choice", "composite"] },
          templateVersion: { type: "integer", const: 1 },
          audioAssetId: { type: "string" },
          data: { type: "object" },
          transcript: {
            type: "array",
            items: {
              type: "object",
              required: ["speaker", "line"],
              properties: {
                speaker: localizedTextSchema(),
                line: { type: "string" },
                translation: localizedTextSchema(),
                terms: localizedTermsSchema,
                tokens: {
                  type: "array",
                  items: {
                    type: "object",
                    required: ["text"],
                    properties: {
                      text: { type: "string" },
                      ref: { type: "string" },
                      reading: {
                        type: "string",
                        description:
                          "Hiragana or katakana pronunciation of this token in this sentence. Dictation accepts the token text or this reading. Omit when the token text is already the accepted spelling.",
                      },
                      clickable: { type: "boolean" },
                      formId: { type: "string", enum: [...FORM_IDS] },
                      formChain: {
                        type: "array",
                        minItems: 1,
                        maxItems: 4,
                        items: { type: "string", enum: [...FORM_IDS] },
                        description:
                          "Ordered pure inflection chain for compound verb forms, e.g. [\"passive\", \"te\"] for 言われて. Split Vて + auxiliary verbs like います into separate tokens rather than putting aspect in formChain.",
                      },
                      senseIndex: {
                        type: "integer",
                        minimum: 0,
                        description: "Required when ref is set. Index of the sense whose gloss and spellings apply to this token.",
                      },
                    },
                  },
                },
                challenge: {
                  type: "object",
                  description:
                    "Optional keyword cloze curated for this sentence. target is an exact substring of line. choices, when present, are 2–6 unique options that include target.",
                  required: ["target"],
                  properties: {
                    target: { type: "string", minLength: 1 },
                    tip: localizedTextSchema(),
                    choices: {
                      type: "array",
                      minItems: 2,
                      maxItems: 6,
                      items: { type: "string", minLength: 1 },
                    },
                  },
                },
                startMs: { type: "integer" },
                endMs: { type: "integer" },
              },
            },
          },
          glossary: {
            type: "object",
            additionalProperties: {
              type: "object",
              required: ["lemma", "pos", "senses"],
              properties: {
                lemma: { type: "string" },
                reading: { type: "string" },
                pos: { type: "string", enum: [...POS_CODES] },
                senses: { type: "array", minItems: 1, items: glossarySenseSchema() },
                forms: {
                  type: "array",
                  items: {
                    type: "object",
                    required: ["id", "surface"],
                    properties: {
                      id: { type: "string", enum: [...FORM_IDS] },
                      surface: { type: "string" },
                    },
                  },
                },
                key: { type: "string" },
                vocabId: { type: "string" },
                homonymId: { type: "integer", minimum: 0, maximum: 99 },
                externalRef: { type: "string", maxLength: 120 },
              },
            },
          },
          features: { type: "object" },
          source: { type: "object" },
          autoPublish: { type: "boolean" },
          createMissingTags: { type: "boolean" },
        },
      },
    },
    {
      name: "get_card",
      description:
        "Read back a card's current payload (audioAssetId, tags, data, transcript, tokens, glossary) so an agent can tweak word segmentation or card fields and re-submit via upsert_card.",
      inputSchema: {
        type: "object",
        required: ["externalId", "visibility"],
        properties: {
          externalId: { type: "string" },
          visibility: { type: "string", enum: ["public", "private"] },
        },
      },
    },
    {
      name: "lookup_vocab",
      description:
        "Look up existing canonical vocabulary entries (by lemma, reading, or orthography/kana alias) before calling upsert_card so new cards reuse canonical vocabId, lemma, reading, pos, and append-only senses ordering. A match with spellingsRequired still returns the entry. Before upsert_card, set each sense's spellings to its kana reading plus any kanji that sense accepts. upsert_card adds missing spellings; revise_vocab_sense replaces them.",
      inputSchema: {
        type: "object",
        required: ["language", "candidates"],
        properties: {
          language: { type: "string", description: "ISO language code such as ja or en." },
          visibility: { type: "string", enum: ["public", "private"] },
          candidates: {
            type: "array",
            minItems: 1,
            maxItems: 100,
            items: {
              type: "object",
              required: ["text"],
              properties: {
                text: { type: "string", minLength: 1, maxLength: 80 },
                reading: { type: "string", minLength: 1, maxLength: 80 },
                pos: { type: "string", enum: [...POS_CODES] },
              },
            },
          },
        },
      },
    },
    {
      name: "get_vocab_occurrences",
      description:
        "Query the cross-card inverted index to find published sentences and audio spans where a canonical vocabulary entry appears, ranked by matching senseIndex and recency.",
      inputSchema: {
        type: "object",
        properties: {
          vocabId: { type: "string", description: "Canonical vocab entry UUID from lookup_vocab or get_card." },
          key: { type: "string", description: "Canonical natural key such as ja:積もる:つもる:v5r (alternative to vocabId)." },
          visibility: { type: "string", enum: ["public", "private"] },
          senseIndex: { type: "integer", minimum: 0 },
          limit: { type: "integer", minimum: 1, maximum: 50 },
        },
      },
    },
    {
      name: "revise_vocab_sense",
      description:
        "Replace one sense's spellings on an existing vocabulary entry. This is the correction path: upsert_card only adds spellings and keeps any already stored. spellings is the full list for that sense, including its kana reading and every kanji it should accept. The change is written to the vocabulary entry and to card glossary copies in the same visibility. Published feed snapshots for that visibility are rebuilt.",
      inputSchema: {
        type: "object",
        required: ["vocabId", "visibility", "senseIndex", "spellings"],
        properties: {
          vocabId: { type: "string", description: "Canonical vocab entry UUID from lookup_vocab or get_card." },
          visibility: { type: "string", enum: ["public", "private"] },
          senseIndex: { type: "integer", minimum: 0 },
          spellings: {
            type: "array",
            minItems: 1,
            maxItems: 8,
            items: { type: "string", minLength: 1, maxLength: 40 },
            description: "Full replacement list: the kana reading plus any kanji this sense accepts.",
          },
        },
      },
    },
    {
      name: "revise_vocab",
      description:
        "Correct an existing vocabulary entry in place. The vocabId stays the same, so cards keep their reference. lemma, reading, pos, and homonymId are the natural key; changing them updates this row instead of creating another entry. If another entry already has the new key, the call is rejected with VOCAB_CONFLICT. sense.index stays stable: gloss replaces only the locale strings you send (an empty string clears that locale), and spellings replaces that sense's full spelling list. forms replaces the form overrides for the resulting pos, or null clears them. A pos change that leaves stored forms invalid is rejected until forms is sent too. Card glossary copies in the same visibility are updated and published snapshots are rebuilt. This does not change token text or token.reading.",
      inputSchema: {
        type: "object",
        required: ["vocabId", "visibility"],
        properties: {
          vocabId: { type: "string", description: "Canonical vocab entry UUID from lookup_vocab or get_card." },
          visibility: { type: "string", enum: ["public", "private"] },
          lemma: { type: "string", description: "Dictionary form. Omit to leave it unchanged." },
          reading: { type: "string", description: "Dictionary-form kana. Send an empty string to clear it. Omit to leave it unchanged." },
          pos: { type: "string", enum: [...POS_CODES], description: "Part of speech. Omit to leave it unchanged." },
          homonymId: { type: "integer", minimum: 0, maximum: 99, description: "Disambiguates entries that share lemma, reading, and pos. Omit to leave it unchanged." },
          externalRef: { type: ["string", "null"], description: "External dictionary id. Null clears it." },
          sense: {
            type: "object",
            required: ["index"],
            properties: {
              index: { type: "integer", minimum: 0 },
              gloss: {
                type: "object",
                additionalProperties: false,
                properties: {
                  en: { type: "string" },
                  "zh-CN": { type: "string" },
                  ja: { type: "string" },
                },
              },
              spellings: {
                type: "array",
                minItems: 1,
                maxItems: 8,
                items: { type: "string", minLength: 1, maxLength: 40 },
                description: "Full replacement list for this sense: its kana reading and any kanji it accepts.",
              },
            },
          },
          forms: {
            type: ["array", "null"],
            items: {
              type: "object",
              required: ["id", "surface"],
              properties: {
                id: { type: "string", enum: [...FORM_IDS] },
                surface: { type: "string" },
              },
            },
          },
        },
      },
    },
    {
      name: "publish_pool",
      description: "Publish reviewing cards and rebuild snapshot JSON for a visibility, optionally limited to tags.",
      inputSchema: {
        type: "object",
        required: ["visibility"],
        properties: {
          visibility: { type: "string", enum: ["public", "private"] },
          tags: { type: "array", items: { type: "string" } },
        },
      },
    },
    {
      name: "archive_card",
      description: "Archive a card and remove it from its snapshot pools.",
      inputSchema: {
        type: "object",
        required: ["externalId", "visibility"],
        properties: {
          externalId: { type: "string" },
          visibility: { type: "string", enum: ["public", "private"] },
          autoPublish: { type: "boolean" },
        },
      },
    },
  ];
}

function parseCreatePool(args: Record<string, unknown>): { ok: true; tool: ParsedTool } | { ok: false; error: ContractError } {
  const visibility = requiredVisibility(args.visibility);
  if (!visibility) return fail("INVALID_INPUT", "visibility must be public or private");
  if (typeof args.slug !== "string" || !SLUG.test(args.slug)) {
    return fail("INVALID_INPUT", "slug must match ^[a-z0-9][a-z0-9-]{0,47}$");
  }
  const label = parsePoolLabel(args.label);
  if (!label.ok) return label;
  const description = parsePoolDescription(args.description, false);
  if (!description.ok) return description;
  const mode = parsePoolMode(args.mode);
  if (!mode.ok) return mode;
  return {
    ok: true,
    tool: {
      name: "create_pool",
      visibility,
      slug: args.slug,
      label: label.value,
      description: description.value ?? undefined,
      ...(mode.value !== undefined ? { mode: mode.value } : {}),
    },
  };
}

function parseUpdatePool(args: Record<string, unknown>): { ok: true; tool: ParsedTool } | { ok: false; error: ContractError } {
  const visibility = requiredVisibility(args.visibility);
  if (!visibility) return fail("INVALID_INPUT", "visibility must be public or private");
  if (typeof args.slug !== "string" || !SLUG.test(args.slug)) {
    return fail("INVALID_INPUT", "slug must match ^[a-z0-9][a-z0-9-]{0,47}$");
  }
  const hasLabel = args.label !== undefined;
  const hasDescription = args.description !== undefined;
  const hasMode = args.mode !== undefined;
  if (!hasLabel && !hasDescription && !hasMode) {
    return fail("INVALID_INPUT", "provide at least one of label, description, or mode");
  }
  const mode = parsePoolMode(args.mode);
  if (!mode.ok) return mode;
  let parsedLabel: LocalizedText | undefined;
  if (hasLabel) {
    const label = parsePoolLabel(args.label);
    if (!label.ok) return label;
    parsedLabel = label.value;
  }
  let parsedDescription: LocalizedText | null | undefined;
  if (hasDescription) {
    const description = parsePoolDescription(args.description, true);
    if (!description.ok) return description;
    parsedDescription = description.value;
  }
  return {
    ok: true,
    tool: {
      name: "update_pool",
      visibility,
      slug: args.slug,
      ...(hasLabel ? { label: parsedLabel } : {}),
      ...(hasDescription ? { description: parsedDescription } : {}),
      ...(mode.value !== undefined ? { mode: mode.value } : {}),
    },
  };
}

function parsePoolMode(
  value: unknown,
): { ok: true; value?: PoolMode } | { ok: false; error: ContractError } {
  if (value == null) return { ok: true, value: undefined };
  if (!isPoolMode(value)) {
    return fail("INVALID_INPUT", "mode must be recommended, sequential, or interactive");
  }
  return { ok: true, value };
}

function parseDeletePool(args: Record<string, unknown>): { ok: true; tool: ParsedTool } | { ok: false; error: ContractError } {
  const visibility = requiredVisibility(args.visibility);
  if (!visibility) return fail("INVALID_INPUT", "visibility must be public or private");
  if (typeof args.slug !== "string" || !SLUG.test(args.slug)) {
    return fail("INVALID_INPUT", "slug must match ^[a-z0-9][a-z0-9-]{0,47}$");
  }
  return {
    ok: true,
    tool: {
      name: "delete_pool",
      visibility,
      slug: args.slug,
    },
  };
}

function parsePoolLabel(
  value: unknown,
): { ok: true; value: LocalizedText } | { ok: false; error: ContractError } {
  const issues: LocalizedIssue[] = [];
  const normalized = normalizeLocalizedText(value, "label", issues, { required: true });
  if (!normalized || issues.length > 0) {
    return fail("INVALID_INPUT", issues[0]?.message ?? "label must be 1–80 characters or a locale map", false, issues);
  }
  if (typeof normalized === "string") {
    const trimmed = normalized.trim();
    if (trimmed === "" || trimmed.length > POOL_LABEL_MAX) {
      return fail("INVALID_INPUT", `label must be 1–${POOL_LABEL_MAX} characters`);
    }
    return { ok: true, value: trimmed };
  }
  const trimmedMap: Partial<Record<(typeof SUPPORTED_LOCALES)[number], string>> = {};
  for (const [locale, text] of Object.entries(normalized)) {
    const trimmed = text.trim();
    if (trimmed === "" || trimmed.length > POOL_LABEL_MAX) {
      return fail("INVALID_INPUT", `label.${locale} must be 1–${POOL_LABEL_MAX} characters`, false, [
        { path: `label.${locale}`, message: `must be 1–${POOL_LABEL_MAX} characters` },
      ]);
    }
    trimmedMap[locale as (typeof SUPPORTED_LOCALES)[number]] = trimmed;
  }
  return { ok: true, value: trimmedMap };
}

function parsePoolDescription(
  value: unknown,
  allowNull: boolean,
): { ok: true; value: LocalizedText | null | undefined } | { ok: false; error: ContractError } {
  if (value === undefined) return { ok: true, value: undefined };
  if (value === null) {
    return allowNull ? { ok: true, value: null } : { ok: true, value: undefined };
  }
  const issues: LocalizedIssue[] = [];
  const normalized = normalizeLocalizedText(value, "description", issues, {
    required: false,
    allowEmptyString: true,
  });
  if (normalized === null || normalized === undefined || issues.length > 0) {
    return fail(
      "INVALID_INPUT",
      issues[0]?.message ?? `description must be a string up to ${POOL_DESCRIPTION_MAX} characters or a locale map`,
      false,
      issues,
    );
  }
  if (typeof normalized === "string") {
    if (normalized.length > POOL_DESCRIPTION_MAX) {
      return fail("INVALID_INPUT", `description must be a string up to ${POOL_DESCRIPTION_MAX} characters`);
    }
    if (allowNull && normalized === "") return { ok: true, value: null };
    return { ok: true, value: normalized };
  }
  for (const [locale, text] of Object.entries(normalized)) {
    if (text.length > POOL_DESCRIPTION_MAX) {
      return fail("INVALID_INPUT", `description.${locale} must be up to ${POOL_DESCRIPTION_MAX} characters`, false, [
        { path: `description.${locale}`, message: `must be up to ${POOL_DESCRIPTION_MAX} characters` },
      ]);
    }
  }
  return { ok: true, value: normalized };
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
  const jsonSize = new TextEncoder().encode(
    JSON.stringify({ data: args.data, transcript: args.transcript ?? [], glossary: args.glossary ?? null }),
  ).byteLength;
  if (jsonSize > JSON_BYTE_LIMIT) return fail("PAYLOAD_TOO_LARGE", "card JSON exceeds 256 KB");
  const tags = parseTags(args.tags);
  if (!tags.ok) return tags;
  const glossaryIssues: LocalizedIssue[] = [];
  const glossary = normalizeGlossary(args.glossary, "glossary", glossaryIssues);
  if (glossary === null || glossaryIssues.length > 0) {
    return fail(
      "INVALID_TEMPLATE_DATA",
      glossaryIssues[0]?.message ?? "invalid glossary",
      false,
      glossaryIssues,
    );
  }
  const transcript = parseTranscript(args.transcript);
  if (!transcript.ok) return transcript;
  const refIssues: LocalizedIssue[] = [];
  for (const [index, line] of transcript.lines.entries()) {
    validateTokenGlossaryRefs(line.tokens, glossary, `transcript.${index}.tokens`, refIssues);
  }
  if (args.templateId === "composite") {
    const presentation = asObject(schema.data.presentation);
    const blocks = Array.isArray(presentation?.blocks) ? presentation.blocks : [];
    for (const [index, block] of blocks.entries()) {
      const tokens = asObject(block)?.tokens as TextToken[] | undefined;
      validateTokenGlossaryRefs(tokens, glossary, `data.presentation.blocks.${index}.tokens`, refIssues);
    }
  }
  if (refIssues.length > 0) {
    return fail("INVALID_TEMPLATE_DATA", refIssues[0]?.message ?? "invalid token glossary references", false, refIssues);
  }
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
      ...(glossary !== undefined ? { glossary } : {}),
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

function parseGetCard(args: Record<string, unknown>): { ok: true; tool: ParsedTool } | { ok: false; error: ContractError } {
  const visibility = requiredVisibility(args.visibility);
  if (!visibility) return fail("INVALID_INPUT", "visibility must be public or private");
  if (typeof args.externalId !== "string" || !EXTERNAL_ID.test(args.externalId)) {
    return fail("INVALID_INPUT", "externalId must be 1–120 letters, numbers, or . _ : -");
  }
  return {
    ok: true,
    tool: {
      name: "get_card",
      externalId: args.externalId,
      visibility,
    },
  };
}

const LANGUAGE_CODE = /^[a-z]{2,8}(?:-[a-z0-9]{2,8})?$/i;
const VOCAB_CANDIDATE_MAX = 100;
const VOCAB_TEXT_MAX = 80;

function parseLookupVocab(args: Record<string, unknown>): { ok: true; tool: ParsedTool } | { ok: false; error: ContractError } {
  if (typeof args.language !== "string" || !LANGUAGE_CODE.test(args.language.trim())) {
    return fail("INVALID_INPUT", "language must be a valid language code such as ja or en");
  }
  const visibility = optionalVisibility(args.visibility);
  if (!visibility.ok) return fail("INVALID_INPUT", "visibility must be public or private");
  if (!Array.isArray(args.candidates) || args.candidates.length === 0 || args.candidates.length > VOCAB_CANDIDATE_MAX) {
    return fail("INVALID_INPUT", `candidates must be an array of 1–${VOCAB_CANDIDATE_MAX} items`);
  }
  const candidates: { text: string; reading?: string; pos?: PosCode }[] = [];
  for (const [index, raw] of args.candidates.entries()) {
    const row = asObject(raw);
    if (!row) return fail("INVALID_INPUT", `candidates.${index} must be an object`);
    const text = typeof row.text === "string" ? row.text.trim() : "";
    if (text === "" || text.length > VOCAB_TEXT_MAX) {
      return fail("INVALID_INPUT", `candidates.${index}.text must be 1–${VOCAB_TEXT_MAX} characters`);
    }
    let reading: string | undefined;
    if (row.reading != null) {
      if (typeof row.reading !== "string" || row.reading.trim() === "" || row.reading.trim().length > VOCAB_TEXT_MAX) {
        return fail("INVALID_INPUT", `candidates.${index}.reading must be 1–${VOCAB_TEXT_MAX} characters`);
      }
      reading = row.reading.trim();
    }
    let pos: PosCode | undefined;
    if (row.pos != null) {
      if (!isPosCode(row.pos)) {
        return fail("INVALID_INPUT", `candidates.${index}.pos must be one of ${POS_CODES.join(", ")}`);
      }
      pos = row.pos;
    }
    candidates.push({
      text,
      ...(reading !== undefined ? { reading } : {}),
      ...(pos !== undefined ? { pos } : {}),
    });
  }
  return {
    ok: true,
    tool: {
      name: "lookup_vocab",
      language: args.language.trim().toLowerCase(),
      visibility: visibility.value,
      candidates,
    },
  };
}

function parseGetVocabOccurrences(
  args: Record<string, unknown>,
): { ok: true; tool: ParsedTool } | { ok: false; error: ContractError } {
  const hasVocabId = args.vocabId != null;
  const hasKey = args.key != null;
  if (!hasVocabId && !hasKey) {
    return fail("INVALID_INPUT", "provide either vocabId or key");
  }
  let vocabId: string | undefined;
  if (hasVocabId) {
    if (typeof args.vocabId !== "string" || !UUID.test(args.vocabId.trim())) {
      return fail("INVALID_INPUT", "vocabId must be a valid uuid");
    }
    vocabId = args.vocabId.trim().toLowerCase();
  }
  let key: string | undefined;
  if (hasKey) {
    if (typeof args.key !== "string" || args.key.trim() === "" || args.key.trim().length > 160) {
      return fail("INVALID_INPUT", "key must be a non-empty string up to 160 characters");
    }
    key = args.key.trim();
  }
  const visibility = optionalVisibility(args.visibility);
  if (!visibility.ok) return fail("INVALID_INPUT", "visibility must be public or private");

  let senseIndex: number | undefined;
  if (args.senseIndex != null) {
    if (typeof args.senseIndex !== "number" || !Number.isInteger(args.senseIndex) || args.senseIndex < 0) {
      return fail("INVALID_INPUT", "senseIndex must be a non-negative integer");
    }
    senseIndex = args.senseIndex;
  }

  let limit: number | undefined;
  if (args.limit != null) {
    if (typeof args.limit !== "number" || !Number.isInteger(args.limit) || args.limit < 1 || args.limit > 50) {
      return fail("INVALID_INPUT", "limit must be an integer between 1 and 50");
    }
    limit = args.limit;
  }

  return {
    ok: true,
    tool: {
      name: "get_vocab_occurrences",
      ...(vocabId !== undefined ? { vocabId } : {}),
      ...(key !== undefined ? { key } : {}),
      visibility: visibility.value,
      ...(senseIndex !== undefined ? { senseIndex } : {}),
      ...(limit !== undefined ? { limit } : {}),
    },
  };
}

function parseReviseVocabSense(
  args: Record<string, unknown>,
): { ok: true; tool: ParsedTool } | { ok: false; error: ContractError } {
  if (typeof args.vocabId !== "string" || !UUID.test(args.vocabId.trim())) {
    return fail("INVALID_INPUT", "vocabId must be a valid uuid");
  }
  const visibility = requiredVisibility(args.visibility);
  if (!visibility) return fail("INVALID_INPUT", "visibility must be public or private");
  if (typeof args.senseIndex !== "number" || !Number.isInteger(args.senseIndex) || args.senseIndex < 0) {
    return fail("INVALID_INPUT", "senseIndex must be a non-negative integer");
  }
  if (!Array.isArray(args.spellings) || args.spellings.length < 1 || args.spellings.length > 8) {
    return fail("INVALID_INPUT", "spellings must list the kana reading and any kanji this sense accepts");
  }
  const spellings: string[] = [];
  for (const [index, item] of args.spellings.entries()) {
    if (typeof item !== "string" || item.trim() === "" || [...item.trim()].length > 40) {
      return fail("INVALID_INPUT", `spellings.${index} must be a non-empty string up to 40 characters`);
    }
    const spelling = item.trim();
    if (!spellings.includes(spelling)) spellings.push(spelling);
  }
  return {
    ok: true,
    tool: {
      name: "revise_vocab_sense",
      vocabId: args.vocabId.trim().toLowerCase(),
      visibility,
      senseIndex: args.senseIndex,
      spellings,
    },
  };
}

function parseReviseVocab(
  args: Record<string, unknown>,
): { ok: true; tool: ParsedTool } | { ok: false; error: ContractError } {
  if (typeof args.vocabId !== "string" || !UUID.test(args.vocabId.trim())) {
    return fail("INVALID_INPUT", "vocabId must be a valid uuid");
  }
  const visibility = requiredVisibility(args.visibility);
  if (!visibility) return fail("INVALID_INPUT", "visibility must be public or private");

  let lemma: string | undefined;
  if (args.lemma !== undefined) {
    if (typeof args.lemma !== "string" || args.lemma.trim() === "" || [...args.lemma.trim()].length > 80) {
      return fail("INVALID_INPUT", "lemma must be a non-empty string up to 80 characters");
    }
    lemma = args.lemma.trim();
  }
  let reading: string | undefined;
  if (args.reading !== undefined) {
    if (typeof args.reading !== "string" || [...args.reading.trim()].length > 80) {
      return fail("INVALID_INPUT", "reading must be a string up to 80 characters");
    }
    reading = args.reading.trim();
  }
  let pos: PosCode | undefined;
  if (args.pos !== undefined) {
    if (!isPosCode(args.pos)) return fail("INVALID_INPUT", `pos must be one of ${POS_CODES.join(", ")}`);
    pos = args.pos;
  }
  let homonymId: number | undefined;
  if (args.homonymId !== undefined) {
    if (typeof args.homonymId !== "number" || !Number.isInteger(args.homonymId) || args.homonymId < 0 || args.homonymId > 99) {
      return fail("INVALID_INPUT", "homonymId must be an integer between 0 and 99");
    }
    homonymId = args.homonymId;
  }
  let externalRef: string | null | undefined;
  if (args.externalRef !== undefined) {
    if (args.externalRef === null) externalRef = null;
    else if (typeof args.externalRef !== "string" || args.externalRef.trim() === "" || args.externalRef.trim().length > 200) {
      return fail("INVALID_INPUT", "externalRef must be a non-empty string up to 200 characters, or null");
    } else externalRef = args.externalRef.trim();
  }

  let sense: Extract<ParsedTool, { name: "revise_vocab" }>["sense"];
  if (args.sense !== undefined) {
    const row = asObject(args.sense);
    if (!row || typeof row.index !== "number" || !Number.isInteger(row.index) || row.index < 0) {
      return fail("INVALID_INPUT", "sense.index must be a non-negative integer");
    }
    let gloss: Partial<Record<"en" | "zh-CN" | "ja", string>> | undefined;
    if (row.gloss !== undefined) {
      const glossRow = asObject(row.gloss);
      if (!glossRow) return fail("INVALID_INPUT", "sense.gloss must be an object");
      gloss = {};
      for (const locale of ["en", "zh-CN", "ja"] as const) {
        if (glossRow[locale] === undefined) continue;
        if (typeof glossRow[locale] !== "string" || [...String(glossRow[locale]).trim()].length > 400) {
          return fail("INVALID_INPUT", `sense.gloss.${locale} must be a string up to 400 characters`);
        }
        gloss[locale] = String(glossRow[locale]).trim();
      }
      if (Object.keys(gloss).length === 0) return fail("INVALID_INPUT", "sense.gloss must include en, zh-CN, or ja");
    }
    let spellings: string[] | undefined;
    if (row.spellings !== undefined) {
      if (!Array.isArray(row.spellings) || row.spellings.length < 1 || row.spellings.length > 8) {
        return fail("INVALID_INPUT", "sense.spellings must list the kana reading and any kanji this sense accepts");
      }
      spellings = [];
      for (const [index, item] of row.spellings.entries()) {
        if (typeof item !== "string" || item.trim() === "" || [...item.trim()].length > 40) {
          return fail("INVALID_INPUT", `sense.spellings.${index} must be a non-empty string up to 40 characters`);
        }
        const spelling = item.trim();
        if (!spellings.includes(spelling)) spellings.push(spelling);
      }
    }
    if (!gloss && !spellings) return fail("INVALID_INPUT", "sense needs gloss or spellings");
    sense = { index: row.index, ...(gloss ? { gloss } : {}), ...(spellings ? { spellings } : {}) };
  }

  let forms: { id: string; surface: string }[] | null | undefined;
  if (args.forms !== undefined) {
    if (args.forms === null) forms = null;
    else if (!Array.isArray(args.forms)) return fail("INVALID_INPUT", "forms must be an array or null");
    else {
      forms = [];
      for (const [index, item] of args.forms.entries()) {
        const row = asObject(item);
        if (!row || typeof row.id !== "string" || typeof row.surface !== "string" || row.surface.trim() === "") {
          return fail("INVALID_INPUT", `forms.${index} must have id and surface`);
        }
        forms.push({ id: row.id, surface: row.surface.trim() });
      }
    }
  }

  if (
    lemma === undefined &&
    reading === undefined &&
    pos === undefined &&
    homonymId === undefined &&
    externalRef === undefined &&
    sense === undefined &&
    forms === undefined
  ) {
    return fail("INVALID_INPUT", "provide a field to change");
  }

  return {
    ok: true,
    tool: {
      name: "revise_vocab",
      vocabId: args.vocabId.trim().toLowerCase(),
      visibility,
      ...(lemma !== undefined ? { lemma } : {}),
      ...(reading !== undefined ? { reading } : {}),
      ...(pos !== undefined ? { pos } : {}),
      ...(homonymId !== undefined ? { homonymId } : {}),
      ...(externalRef !== undefined ? { externalRef } : {}),
      ...(sense !== undefined ? { sense } : {}),
      ...(forms !== undefined ? { forms } : {}),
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

function parseChallenge(
  value: unknown,
  line: string,
  index: number,
): { ok: true; value?: SentenceChallenge } | { ok: false; error: ContractError } {
  if (value == null) return { ok: true, value: undefined };
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return fail("INVALID_INPUT", `transcript line ${index} challenge must be an object`);
  }
  const row = value as Record<string, unknown>;
  if (typeof row.target !== "string" || row.target.trim() === "" || !line.includes(row.target)) {
    return fail("INVALID_INPUT", `transcript line ${index} challenge.target must be a non-empty substring of line`);
  }
  const tipIssues: LocalizedIssue[] = [];
  const tip = normalizeLocalizedText(row.tip, `transcript.${index}.challenge.tip`, tipIssues, {
    required: false,
    allowEmptyString: true,
  });
  if (tip === null || tipIssues.length > 0) {
    return fail(
      "INVALID_INPUT",
      tipIssues[0]?.message ?? `transcript line ${index} challenge.tip must be a string or locale map`,
      false,
      tipIssues,
    );
  }
  let choices: string[] | undefined;
  if (row.choices != null) {
    if (!Array.isArray(row.choices) || row.choices.length < 2 || row.choices.length > 6) {
      return fail("INVALID_INPUT", `transcript line ${index} challenge.choices must be 2–6 unique non-empty strings including target`);
    }
    const parsed: string[] = [];
    for (const choice of row.choices) {
      if (typeof choice !== "string" || choice.trim() === "") {
        return fail("INVALID_INPUT", `transcript line ${index} challenge.choices must be 2–6 unique non-empty strings including target`);
      }
      parsed.push(choice.trim());
    }
    if (new Set(parsed).size !== parsed.length || !parsed.includes(row.target)) {
      return fail("INVALID_INPUT", `transcript line ${index} challenge.choices must be 2–6 unique non-empty strings including target`);
    }
    choices = parsed;
  }
  const challenge: SentenceChallenge = { target: row.target };
  if (typeof tip === "string") {
    if (tip.trim() !== "") challenge.tip = tip;
  } else if (tip) {
    challenge.tip = tip;
  }
  if (choices) challenge.choices = choices;
  return { ok: true, value: challenge };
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
    const tokenIssues: LocalizedIssue[] = [];
    const tokens = normalizeTokens(row.tokens, row.line, `transcript.${index}.tokens`, tokenIssues);
    if (tokens === null || tokenIssues.length > 0) {
      return fail(
        "INVALID_TEMPLATE_DATA",
        tokenIssues[0]?.message ?? `transcript line ${index} has invalid tokens`,
        false,
        tokenIssues,
      );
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
    const challenge = parseChallenge(row.challenge, row.line, index);
    if (!challenge.ok) return challenge;
    lines.push({
      speaker: speaker ?? "",
      line: row.line,
      translation: translation ?? undefined,
      terms,
      ...(tokens !== undefined ? { tokens } : {}),
      ...(challenge.value !== undefined ? { challenge: challenge.value } : {}),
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
