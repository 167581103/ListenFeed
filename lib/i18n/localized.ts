import { DEFAULT_LOCALE, SUPPORTED_LOCALES, isSupportedLocale, type Locale } from "./locale";

export type LocalizedText = string | Partial<Record<Locale, string>>;
export type LocalizedTerms = string[] | Partial<Record<Locale, string[]>>;

export type VocabIssueSense = {
  index: number;
  gloss: LocalizedText | null;
  spellings: string[] | null;
  kanaOnly?: true;
};

export type VocabIssue = {
  ref?: string;
  lemma: string;
  reading?: string;
  pos: string;
  senses: VocabIssueSense[];
};

export type LocalizedIssue = { path: string; message: string; vocab?: VocabIssue };

const LOCALE_LIST = SUPPORTED_LOCALES.join(", ");

export function resolveLocalizedText(value: unknown, locale: Locale): string {
  if (typeof value === "string") return value;
  if (!isPlainObject(value)) return "";
  const direct = value[locale];
  if (typeof direct === "string" && direct.trim() !== "") return direct;
  const fallback = value[DEFAULT_LOCALE];
  if (typeof fallback === "string" && fallback.trim() !== "") return fallback;
  for (const key of SUPPORTED_LOCALES) {
    const candidate = value[key];
    if (typeof candidate === "string" && candidate.trim() !== "") return candidate;
  }
  for (const candidate of Object.values(value)) {
    if (typeof candidate === "string" && candidate.trim() !== "") return candidate;
  }
  return "";
}

export function resolveLocalizedTerms(value: unknown, locale: Locale): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string" && item !== "");
  }
  if (!isPlainObject(value)) return [];
  const direct = asStringArray(value[locale]);
  if (direct && direct.length > 0) return direct;
  const fallback = asStringArray(value[DEFAULT_LOCALE]);
  if (fallback && fallback.length > 0) return fallback;
  for (const key of SUPPORTED_LOCALES) {
    const candidate = asStringArray(value[key]);
    if (candidate && candidate.length > 0) return candidate;
  }
  for (const candidate of Object.values(value)) {
    const parsed = asStringArray(candidate);
    if (parsed && parsed.length > 0) return parsed;
  }
  return [];
}

export function isLocalizedMap(value: unknown): value is Record<string, unknown> {
  return isPlainObject(value);
}

export function normalizeLocalizedText(
  value: unknown,
  path: string,
  errors: LocalizedIssue[],
  options: { required: boolean; allowEmptyString?: boolean },
): LocalizedText | undefined | null {
  if (value == null) {
    if (options.required) {
      errors.push({ path, message: "must be a non-empty string or locale map" });
      return null;
    }
    return undefined;
  }
  if (typeof value === "string") {
    if (options.required && value.trim() === "") {
      errors.push({ path, message: "must be a non-empty string or locale map" });
      return null;
    }
    if (!options.required && !options.allowEmptyString && value.trim() === "") {
      return "";
    }
    return value;
  }
  if (!isPlainObject(value)) {
    errors.push({ path, message: `must be a string or an object keyed by ${LOCALE_LIST}` });
    return null;
  }
  const entries = Object.entries(value);
  if (entries.length === 0) {
    errors.push({ path, message: `locale map must contain at least one of ${LOCALE_LIST}` });
    return null;
  }
  const normalized: Partial<Record<Locale, string>> = {};
  let failed = false;
  let hasNonEmpty = false;
  for (const [key, entry] of entries) {
    if (!isSupportedLocale(key)) {
      errors.push({ path: `${path}.${key}`, message: `unsupported locale "${key}"; expected one of ${LOCALE_LIST}` });
      failed = true;
      continue;
    }
    if (typeof entry !== "string") {
      errors.push({ path: `${path}.${key}`, message: "must be a string" });
      failed = true;
      continue;
    }
    if (options.required && entry.trim() === "") {
      errors.push({ path: `${path}.${key}`, message: "must be a non-empty string" });
      failed = true;
      continue;
    }
    if (entry.trim() !== "") hasNonEmpty = true;
    normalized[key] = entry;
  }
  if (options.required && !hasNonEmpty && !failed) {
    errors.push({ path, message: "locale map must contain at least one non-empty string" });
    return null;
  }
  return failed ? null : normalized;
}

export function normalizeLocalizedTerms(
  value: unknown,
  path: string,
  errors: LocalizedIssue[],
): LocalizedTerms | null {
  if (value == null) return [];
  if (Array.isArray(value)) {
    if (value.some((term) => typeof term !== "string" || term === "")) {
      errors.push({ path, message: "terms must be non-empty strings" });
      return null;
    }
    return value as string[];
  }
  if (!isPlainObject(value)) {
    errors.push({ path, message: `terms must be a string array or an object keyed by ${LOCALE_LIST}` });
    return null;
  }
  const entries = Object.entries(value);
  if (entries.length === 0) return [];
  const normalized: Partial<Record<Locale, string[]>> = {};
  let failed = false;
  for (const [key, entry] of entries) {
    if (!isSupportedLocale(key)) {
      errors.push({ path: `${path}.${key}`, message: `unsupported locale "${key}"; expected one of ${LOCALE_LIST}` });
      failed = true;
      continue;
    }
    if (!Array.isArray(entry) || entry.some((term) => typeof term !== "string" || term === "")) {
      errors.push({ path: `${path}.${key}`, message: "terms must be an array of non-empty strings" });
      failed = true;
      continue;
    }
    normalized[key] = entry as string[];
  }
  return failed ? null : normalized;
}

function asStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((item): item is string => typeof item === "string" && item !== "");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
