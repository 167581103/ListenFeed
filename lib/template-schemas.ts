import {
  DEFAULT_LOCALE,
  SUPPORTED_LOCALES,
  normalizeLocalizedTerms,
  normalizeLocalizedText,
  type LocalizedTerms,
  type LocalizedText,
} from "./i18n";

export const TEMPLATE_IDS = ["choice", "read", "composite"] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

export const PRESENTATION_KINDS = ["brief", "article", "dialogue"] as const;
export type PresentationKind = (typeof PRESENTATION_KINDS)[number];

export const TASK_KINDS = ["single_choice", "cloze"] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

export const REVEAL_MODES = ["before", "at_ratio", "after"] as const;
export type RevealMode = (typeof REVEAL_MODES)[number];

export type FieldError = { path: string; message: string };
export type SchemaResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; errors: FieldError[] };

const LEVELS = new Set(["A1", "A2", "B1", "B2", "C1", "C2"]);
const PRESENTATION_KIND_SET = new Set<string>(PRESENTATION_KINDS);
const TASK_KIND_SET = new Set<string>(TASK_KINDS);
const REVEAL_MODE_SET = new Set<string>(REVEAL_MODES);

type Block = { speaker?: LocalizedText; text: string; translation?: LocalizedText; terms: LocalizedTerms };
type ChoiceOption = { id: string; label: LocalizedText };
type ClozeSegment =
  | { type: "text"; value: string }
  | { type: "blank"; id: string; answer: string; choices: string[] };

export function isTemplateId(value: string): value is TemplateId {
  return (TEMPLATE_IDS as readonly string[]).includes(value);
}

export function validateTemplateData(templateId: string, version: number, data: unknown): SchemaResult {
  if (!isTemplateId(templateId) || version !== 1) {
    return { ok: false, errors: [{ path: "template", message: "template must be choice@1, read@1, or composite@1" }] };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, errors: [{ path: "data", message: "data must be an object" }] };
  }
  const record = data as Record<string, unknown>;
  if (templateId === "choice") return validateChoice(record);
  if (templateId === "read") return validateRead(record);
  return validateComposite(record);
}

export function templateCatalog(): unknown {
  const localizedTextSchema = {
    description: `Plain string or locale map keyed by ${SUPPORTED_LOCALES.join(", ")}. Include "${DEFAULT_LOCALE}" as the default fallback for multi-language cards.`,
    oneOf: [
      { type: "string" },
      {
        type: "object",
        additionalProperties: false,
        properties: {
          en: { type: "string" },
          "zh-CN": { type: "string" },
          ja: { type: "string" },
        },
      },
    ],
  };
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

  return {
    i18n: {
      locales: [...SUPPORTED_LOCALES],
      defaultLocale: DEFAULT_LOCALE,
      fallbackOrder: ["activeLocale", DEFAULT_LOCALE, "firstAvailable"],
      rule: "Keep target-language audio text (transcript[].line, blocks[].text, cloze segments/choices) as plain strings. Provide learner-facing copy (pool label/description, composite@1 title/summary/notes/prompt/option labels/speaker/translation/terms, and transcript speaker/translation/terms) as locale maps keyed by en / zh-CN / ja (including en).",
    },
    templates: [
      {
        templateId: "choice",
        version: 1,
        description: "选题。播放过一定进度后选项出现，点一次即判。",
        data: {
          type: "object",
          required: ["title", "options", "answerId"],
          properties: {
            title: { type: "string" },
            options: { type: "array", items: { type: "object", required: ["id", "label"] } },
            answerId: { type: "string" },
            revealRatio: { type: "number" },
          },
        },
        example: {
          title: "Where are they?",
          options: [
            { id: "a", label: "At a cafe" },
            { id: "b", label: "At a station" },
          ],
          answerId: "a",
          revealRatio: 0.68,
        },
      },
      {
        templateId: "read",
        version: 1,
        description: "阅读。把逐句文本、翻译和术语铺在可交互区里。",
        data: {
          type: "object",
          required: ["title", "blocks"],
          properties: {
            title: { type: "string" },
            blocks: { type: "array" },
            notes: { type: "string" },
          },
        },
        example: {
          title: "10月19日新闻",
          blocks: [{ speaker: "アナウンサー", text: "今日のニュースです。", translation: "今天的新闻。", terms: [] }],
          notes: "可选学习笔记",
        },
      },
      {
        templateId: "composite",
        version: 1,
        description: "复合卡片。默认展示顺序任务，顶部可切换到原译文视图（复用 transcript；未答完时以矩形遮蔽，点击后确认展开，答完自动展开）。面向学习者的文案支持多语对象（en / zh-CN / ja）。",
        data: {
          type: "object",
          required: ["title", "presentation"],
          properties: {
            title: localizedTextSchema,
            presentation: {
              type: "object",
              required: ["kind"],
              properties: {
                kind: { type: "string", enum: [...PRESENTATION_KINDS] },
                summary: localizedTextSchema,
                blocks: {
                  type: "array",
                  items: {
                    type: "object",
                    required: ["text"],
                    properties: {
                      speaker: localizedTextSchema,
                      text: { type: "string" },
                      translation: localizedTextSchema,
                      terms: localizedTermsSchema,
                    },
                  },
                },
                notes: localizedTextSchema,
              },
            },
            tasks: {
              type: "array",
              maxItems: 3,
              items: {
                type: "object",
                required: ["id", "kind", "prompt"],
                properties: {
                  id: { type: "string" },
                  kind: { type: "string", enum: [...TASK_KINDS] },
                  prompt: localizedTextSchema,
                  revealMode: { type: "string", enum: [...REVEAL_MODES] },
                  revealRatio: { type: "number" },
                  evidenceSentenceIndex: { type: "integer", minimum: 0 },
                  options: {
                    type: "array",
                    minItems: 2,
                    maxItems: 6,
                    items: {
                      type: "object",
                      required: ["id", "label"],
                      properties: { id: { type: "string" }, label: localizedTextSchema },
                    },
                  },
                  answerId: { type: "string" },
                  segments: { type: "array" },
                },
              },
            },
          },
        },
        example: {
          title: { en: "Ordering coffee", "zh-CN": "点咖啡", ja: "コーヒーを注文する" },
          presentation: {
            kind: "dialogue",
            summary: {
              en: "Two people at a cafe.",
              "zh-CN": "两人在咖啡馆点单。",
              ja: "カフェでの短い会話。",
            },
            notes: {
              en: "Use please when ordering.",
              "zh-CN": "点单时用 please。",
              ja: "注文のときは please を添えます。",
            },
          },
          tasks: [
            {
              id: "where",
              kind: "single_choice",
              prompt: { en: "Where are they?", "zh-CN": "他们在哪里？", ja: "二人はどこにいますか？" },
              revealMode: "at_ratio",
              revealRatio: 0.68,
              evidenceSentenceIndex: 0,
              options: [
                { id: "cafe", label: { en: "At a cafe", "zh-CN": "在咖啡馆", ja: "カフェ" } },
                { id: "station", label: { en: "At a station", "zh-CN": "在车站", ja: "駅" } },
              ],
              answerId: "cafe",
            },
            {
              id: "order",
              kind: "cloze",
              prompt: { en: "Fill in the order.", "zh-CN": "听音补全点单表达。", ja: "注文の表現を補いましょう。" },
              segments: [
                { type: "text", value: "Coffee, " },
                { type: "blank", id: "please", answer: "please", choices: ["please", "station"] },
                { type: "text", value: "." },
              ],
            },
          ],
        },
      },
    ],
  };
}

function validateChoice(data: Record<string, unknown>): SchemaResult {
  const errors: FieldError[] = [];
  const title = requiredString(data.title, "data.title", errors);
  const options = Array.isArray(data.options) ? data.options : null;
  if (!options || options.length < 2) errors.push({ path: "data.options", message: "at least 2 options are required" });
  const ids = new Set<string>();
  const normalized: ChoiceOption[] = [];
  for (const [index, option] of (options ?? []).entries()) {
    if (!option || typeof option !== "object") {
      errors.push({ path: `data.options.${index}`, message: "option must be an object" });
      continue;
    }
    const row = option as Record<string, unknown>;
    if (typeof row.id !== "string" || row.id === "" || typeof row.label !== "string" || row.label === "") {
      errors.push({ path: `data.options.${index}`, message: "option needs a non-empty id and label" });
      continue;
    }
    if (ids.has(row.id)) errors.push({ path: `data.options.${index}.id`, message: `duplicate option id "${row.id}"` });
    ids.add(row.id);
    normalized.push({ id: row.id, label: row.label });
  }
  if (typeof data.answerId !== "string" || !ids.has(data.answerId)) {
    errors.push({ path: "data.answerId", message: "answerId must match one of the option ids" });
  }
  let revealRatio = 0.68;
  if (data.revealRatio != null) {
    if (typeof data.revealRatio !== "number" || data.revealRatio < 0 || data.revealRatio > 1) {
      errors.push({ path: "data.revealRatio", message: "revealRatio must be a number from 0 to 1" });
    } else {
      revealRatio = data.revealRatio;
    }
  }
  if (errors.length > 0 || title == null) return { ok: false, errors };
  return {
    ok: true,
    data: { title, options: normalized, answerId: data.answerId, revealRatio },
  };
}

function validateRead(data: Record<string, unknown>): SchemaResult {
  const errors: FieldError[] = [];
  const title = requiredString(data.title, "data.title", errors);
  const blocksIn = Array.isArray(data.blocks) ? data.blocks : null;
  if (!blocksIn || blocksIn.length === 0) errors.push({ path: "data.blocks", message: "at least one block is required" });
  const blocks: { speaker?: string; text: string; translation?: string; terms: string[] }[] = [];
  for (const [index, block] of (blocksIn ?? []).entries()) {
    if (!block || typeof block !== "object") {
      errors.push({ path: `data.blocks.${index}`, message: "block must be an object" });
      continue;
    }
    const row = block as Record<string, unknown>;
    if (typeof row.text !== "string" || row.text === "") {
      errors.push({ path: `data.blocks.${index}.text`, message: "text must be a non-empty string" });
      continue;
    }
    let speaker: string | undefined;
    if (row.speaker != null) {
      if (typeof row.speaker !== "string") errors.push({ path: `data.blocks.${index}.speaker`, message: "speaker must be a string" });
      else speaker = row.speaker;
    }
    let translation: string | undefined;
    if (row.translation != null) {
      if (typeof row.translation !== "string") {
        errors.push({ path: `data.blocks.${index}.translation`, message: "translation must be a string" });
      } else translation = row.translation;
    }
    const terms = normalizeTerms(row.terms, `data.blocks.${index}.terms`, errors);
    if (terms) blocks.push({ speaker, text: row.text, translation, terms });
  }
  let notes: string | undefined;
  if (data.notes != null) {
    if (typeof data.notes !== "string") errors.push({ path: "data.notes", message: "notes must be a string" });
    else notes = data.notes;
  }
  if (errors.length > 0 || title == null) return { ok: false, errors };
  return { ok: true, data: { title, blocks, notes } };
}

function validateComposite(data: Record<string, unknown>): SchemaResult {
  const errors: FieldError[] = [];
  const title = normalizeLocalizedText(data.title, "data.title", errors, { required: true });
  const presentation = normalizePresentation(data.presentation, errors);
  const tasks = normalizeTasks(data.tasks, errors);
  if (errors.length > 0 || title == null || presentation == null || tasks == null) return { ok: false, errors };
  return { ok: true, data: { title, presentation, tasks } };
}

function normalizePresentation(value: unknown, errors: FieldError[]): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    errors.push({ path: "data.presentation", message: "presentation must be an object" });
    return null;
  }
  const row = value as Record<string, unknown>;
  let failed = false;
  if (!isPresentationKind(row.kind)) {
    errors.push({ path: "data.presentation.kind", message: "kind must be brief, article, or dialogue" });
    failed = true;
  }
  const summary = normalizeLocalizedText(row.summary, "data.presentation.summary", errors, {
    required: false,
    allowEmptyString: true,
  });
  if (summary === null) failed = true;
  const blocks = normalizeBlocks(row.blocks, "data.presentation.blocks", errors, false);
  if (blocks == null) failed = true;
  const notes = normalizeLocalizedText(row.notes, "data.presentation.notes", errors, {
    required: false,
    allowEmptyString: true,
  });
  if (notes === null) failed = true;
  if (failed || !isPresentationKind(row.kind) || blocks == null) return null;
  return {
    kind: row.kind,
    ...(summary !== undefined && summary !== null ? { summary } : {}),
    blocks,
    ...(notes !== undefined && notes !== null ? { notes } : {}),
  };
}

function normalizeBlocks(value: unknown, path: string, errors: FieldError[], required: boolean): Block[] | null {
  if (value == null) {
    if (required) errors.push({ path, message: "at least one block is required" });
    return required ? null : [];
  }
  if (!Array.isArray(value)) {
    errors.push({ path, message: "blocks must be an array" });
    return null;
  }
  if (required && value.length === 0) {
    errors.push({ path, message: "at least one block is required" });
    return null;
  }
  const blocks: Block[] = [];
  let failed = false;
  for (const [index, block] of value.entries()) {
    const parsed = normalizeBlock(block, `${path}.${index}`, errors);
    if (!parsed) failed = true;
    else blocks.push(parsed);
  }
  if (failed) return null;
  return blocks;
}

function normalizeBlock(value: unknown, path: string, errors: FieldError[]): Block | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    errors.push({ path, message: "block must be an object" });
    return null;
  }
  const row = value as Record<string, unknown>;
  let failed = false;
  if (typeof row.text !== "string" || row.text === "") {
    errors.push({ path: `${path}.text`, message: "text must be a non-empty string" });
    failed = true;
  }
  const speaker = normalizeLocalizedText(row.speaker, `${path}.speaker`, errors, {
    required: false,
    allowEmptyString: true,
  });
  if (speaker === null) failed = true;
  const translation = normalizeLocalizedText(row.translation, `${path}.translation`, errors, {
    required: false,
    allowEmptyString: true,
  });
  if (translation === null) failed = true;
  const terms = normalizeLocalizedTerms(row.terms, `${path}.terms`, errors);
  if (!terms) failed = true;
  if (failed || typeof row.text !== "string" || row.text === "" || !terms) return null;
  return {
    ...(speaker !== undefined && speaker !== null ? { speaker } : {}),
    text: row.text,
    ...(translation !== undefined && translation !== null ? { translation } : {}),
    terms,
  };
}

function normalizeTasks(value: unknown, errors: FieldError[]): Record<string, unknown>[] | null {
  if (value == null) return [];
  if (!Array.isArray(value)) {
    errors.push({ path: "data.tasks", message: "tasks must be an array" });
    return null;
  }
  let failed = false;
  if (value.length > 3) {
    errors.push({ path: "data.tasks", message: "tasks must have at most 3 items" });
    failed = true;
  }
  const ids = new Set<string>();
  const tasks: Record<string, unknown>[] = [];
  for (const [index, task] of value.entries()) {
    const parsed = normalizeTask(task, index, ids, errors);
    if (!parsed) failed = true;
    else tasks.push(parsed);
  }
  if (failed) return null;
  return tasks;
}

function normalizeTask(
  value: unknown,
  index: number,
  ids: Set<string>,
  errors: FieldError[],
): Record<string, unknown> | null {
  const path = `data.tasks.${index}`;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    errors.push({ path, message: "task must be an object" });
    return null;
  }
  const row = value as Record<string, unknown>;
  let failed = false;
  const id = requiredString(row.id, `${path}.id`, errors);
  if (id == null) failed = true;
  else if (ids.has(id)) {
    errors.push({ path: `${path}.id`, message: `duplicate task id "${id}"` });
    failed = true;
  } else ids.add(id);

  if (!isTaskKind(row.kind)) {
    errors.push({ path: `${path}.kind`, message: "kind must be single_choice or cloze" });
    failed = true;
  }
  const prompt = normalizeLocalizedText(row.prompt, `${path}.prompt`, errors, { required: true });
  if (prompt == null) failed = true;

  let revealMode: RevealMode | null = null;
  if (row.revealMode == null) {
    if (isTaskKind(row.kind)) revealMode = row.kind === "cloze" ? "before" : "at_ratio";
  } else if (!isRevealMode(row.revealMode)) {
    errors.push({ path: `${path}.revealMode`, message: "revealMode must be before, at_ratio, or after" });
    failed = true;
  } else revealMode = row.revealMode;

  let revealRatio = 0.68;
  if (row.revealRatio != null) {
    if (typeof row.revealRatio !== "number" || row.revealRatio < 0 || row.revealRatio > 1) {
      errors.push({ path: `${path}.revealRatio`, message: "revealRatio must be a number from 0 to 1" });
      failed = true;
    } else revealRatio = row.revealRatio;
  }

  let evidenceSentenceIndex: number | undefined;
  if (row.evidenceSentenceIndex != null) {
    const evidence = row.evidenceSentenceIndex;
    if (typeof evidence !== "number" || !Number.isInteger(evidence) || evidence < 0) {
      errors.push({ path: `${path}.evidenceSentenceIndex`, message: "must be a non-negative integer" });
      failed = true;
    } else evidenceSentenceIndex = evidence;
  }

  let body: Record<string, unknown> | null = null;
  if (row.kind === "single_choice") {
    body = normalizeSingleChoice(row, path, errors);
    if (!body) failed = true;
  } else if (row.kind === "cloze") {
    body = normalizeCloze(row, path, errors);
    if (!body) failed = true;
  }

  if (failed || id == null || prompt == null || revealMode == null || body == null) return null;
  return {
    id,
    kind: row.kind,
    prompt,
    revealMode,
    revealRatio,
    ...(evidenceSentenceIndex !== undefined ? { evidenceSentenceIndex } : {}),
    ...body,
  };
}

function normalizeSingleChoice(row: Record<string, unknown>, path: string, errors: FieldError[]): Record<string, unknown> | null {
  const parsed = normalizeOptions(row.options, `${path}.options`, errors);
  const answerOk = typeof row.answerId === "string" && parsed.ids.has(row.answerId);
  if (!answerOk) errors.push({ path: `${path}.answerId`, message: "answerId must match one of the option ids" });
  if (!parsed.ok || !answerOk || typeof row.answerId !== "string") return null;
  return { options: parsed.options, answerId: row.answerId };
}

function normalizeOptions(
  value: unknown,
  path: string,
  errors: FieldError[],
): { ok: boolean; options: ChoiceOption[]; ids: Set<string> } {
  let ok = true;
  if (!Array.isArray(value) || value.length < 2 || value.length > 6) {
    errors.push({ path, message: "options must have 2 to 6 items" });
    ok = false;
  }
  const ids = new Set<string>();
  const options: ChoiceOption[] = [];
  for (const [index, option] of (Array.isArray(value) ? value : []).entries()) {
    if (!option || typeof option !== "object" || Array.isArray(option)) {
      errors.push({ path: `${path}.${index}`, message: "option must be an object" });
      ok = false;
      continue;
    }
    const row = option as Record<string, unknown>;
    if (typeof row.id !== "string" || row.id === "") {
      errors.push({ path: `${path}.${index}`, message: "option needs a non-empty id and label" });
      ok = false;
      continue;
    }
    const labelErrors: FieldError[] = [];
    const label = normalizeLocalizedText(row.label, `${path}.${index}.label`, labelErrors, { required: true });
    if (label == null) {
      if (typeof row.label === "string" || row.label == null) {
        errors.push({ path: `${path}.${index}`, message: "option needs a non-empty id and label" });
      } else {
        errors.push(...labelErrors);
      }
      ok = false;
      continue;
    }
    if (ids.has(row.id)) {
      errors.push({ path: `${path}.${index}.id`, message: `duplicate option id "${row.id}"` });
      ok = false;
    }
    ids.add(row.id);
    options.push({ id: row.id, label });
  }
  return { ok, options, ids };
}

function normalizeCloze(row: Record<string, unknown>, path: string, errors: FieldError[]): Record<string, unknown> | null {
  const segments = normalizeSegments(row.segments, `${path}.segments`, errors);
  if (!segments) return null;
  return { segments };
}

function normalizeSegments(value: unknown, path: string, errors: FieldError[]): ClozeSegment[] | null {
  if (!Array.isArray(value) || value.length === 0) {
    errors.push({ path, message: "segments must be a non-empty array" });
    return null;
  }
  let failed = false;
  let blankCount = 0;
  const blankIds = new Set<string>();
  const segments: ClozeSegment[] = [];
  for (const [index, segment] of value.entries()) {
    const segPath = `${path}.${index}`;
    if (!segment || typeof segment !== "object" || Array.isArray(segment)) {
      errors.push({ path: segPath, message: "segment must be an object" });
      failed = true;
      continue;
    }
    const row = segment as Record<string, unknown>;
    if (row.type === "text") {
      if (typeof row.value !== "string") {
        errors.push({ path: `${segPath}.value`, message: "value must be a string" });
        failed = true;
        continue;
      }
      segments.push({ type: "text", value: row.value });
      continue;
    }
    if (row.type === "blank") {
      blankCount += 1;
      const blank = normalizeBlank(row, segPath, blankIds, errors);
      if (!blank) failed = true;
      else segments.push(blank);
      continue;
    }
    errors.push({ path: `${segPath}.type`, message: "type must be text or blank" });
    failed = true;
  }
  if (blankCount < 1 || blankCount > 5) {
    errors.push({ path, message: "blank count must be from 1 to 5" });
    failed = true;
  }
  if (failed) return null;
  return segments;
}

function normalizeBlank(
  row: Record<string, unknown>,
  path: string,
  ids: Set<string>,
  errors: FieldError[],
): Extract<ClozeSegment, { type: "blank" }> | null {
  let failed = false;
  if (typeof row.id !== "string" || row.id === "") {
    errors.push({ path: `${path}.id`, message: "must be a non-empty string" });
    failed = true;
  } else if (ids.has(row.id)) {
    errors.push({ path: `${path}.id`, message: `duplicate blank id "${row.id}"` });
    failed = true;
  } else ids.add(row.id);

  if (typeof row.answer !== "string" || row.answer === "") {
    errors.push({ path: `${path}.answer`, message: "must be a non-empty string" });
    failed = true;
  }
  const choices = normalizeChoices(row.choices, `${path}.choices`, errors);
  if (!choices) failed = true;
  else if (typeof row.answer === "string" && row.answer !== "" && !choices.includes(row.answer)) {
    errors.push({ path: `${path}.choices`, message: "choices must include the answer" });
    failed = true;
  }
  if (
    failed ||
    typeof row.id !== "string" ||
    row.id === "" ||
    typeof row.answer !== "string" ||
    row.answer === "" ||
    !choices ||
    !choices.includes(row.answer)
  ) {
    return null;
  }
  return { type: "blank", id: row.id, answer: row.answer, choices };
}

function normalizeChoices(value: unknown, path: string, errors: FieldError[]): string[] | null {
  if (!Array.isArray(value)) {
    errors.push({ path, message: "choices must have 2 to 6 items" });
    return null;
  }
  let failed = false;
  if (value.length < 2 || value.length > 6) {
    errors.push({ path, message: "choices must have 2 to 6 items" });
    failed = true;
  }
  const seen = new Set<string>();
  const choices: string[] = [];
  for (const [index, choice] of value.entries()) {
    if (typeof choice !== "string" || choice === "") {
      errors.push({ path: `${path}.${index}`, message: "must be a non-empty string" });
      failed = true;
      continue;
    }
    if (seen.has(choice)) {
      errors.push({ path: `${path}.${index}`, message: `duplicate choice "${choice}"` });
      failed = true;
      continue;
    }
    seen.add(choice);
    choices.push(choice);
  }
  if (failed) return null;
  return choices;
}

function isPresentationKind(value: unknown): value is PresentationKind {
  return typeof value === "string" && PRESENTATION_KIND_SET.has(value);
}

function isTaskKind(value: unknown): value is TaskKind {
  return typeof value === "string" && TASK_KIND_SET.has(value);
}

function isRevealMode(value: unknown): value is RevealMode {
  return typeof value === "string" && REVEAL_MODE_SET.has(value);
}

export function validateLevel(level: unknown): string | null {
  if (level == null) return null;
  if (typeof level !== "string" || !LEVELS.has(level)) return "level must be a CEFR value (A1–C2)";
  return null;
}

function requiredString(value: unknown, path: string, errors: FieldError[]): string | null {
  if (typeof value !== "string" || value.trim() === "") {
    errors.push({ path, message: "must be a non-empty string" });
    return null;
  }
  return value;
}

function normalizeTerms(value: unknown, path: string, errors: FieldError[]): string[] | null {
  if (value == null) return [];
  if (!Array.isArray(value) || value.some((term) => typeof term !== "string" || term === "")) {
    errors.push({ path, message: "terms must be non-empty strings" });
    return null;
  }
  return value as string[];
}
