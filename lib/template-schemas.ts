export const TEMPLATE_IDS = ["choice", "read"] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

export type FieldError = { path: string; message: string };
export type SchemaResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; errors: FieldError[] };

const LEVELS = new Set(["A1", "A2", "B1", "B2", "C1", "C2"]);

export function isTemplateId(value: string): value is TemplateId {
  return (TEMPLATE_IDS as readonly string[]).includes(value);
}

export function validateTemplateData(templateId: string, version: number, data: unknown): SchemaResult {
  if (!isTemplateId(templateId) || version !== 1) {
    return { ok: false, errors: [{ path: "template", message: "template must be choice@1 or read@1" }] };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, errors: [{ path: "data", message: "data must be an object" }] };
  }
  const record = data as Record<string, unknown>;
  return templateId === "choice" ? validateChoice(record) : validateRead(record);
}

export function templateCatalog(): unknown {
  return {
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
    ],
  };
}

function validateChoice(data: Record<string, unknown>): SchemaResult {
  const errors: FieldError[] = [];
  const title = requiredString(data.title, "data.title", errors);
  const options = Array.isArray(data.options) ? data.options : null;
  if (!options || options.length < 2) errors.push({ path: "data.options", message: "at least 2 options are required" });
  const ids = new Set<string>();
  const normalized: { id: string; label: string }[] = [];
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
