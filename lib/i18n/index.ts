import { DEFAULT_LOCALE, type Locale } from "./locale";
import { en } from "./messages/en";
import { ja } from "./messages/ja";
import { zhCN, type MessageCatalog, type MessageKey } from "./messages/zh-CN";

export {
  DEFAULT_LOCALE,
  LOCALE_LABELS,
  SUPPORTED_LOCALES,
  extractRequestCountry,
  isSupportedLocale,
  localeFromAcceptLanguage,
  localeFromCountry,
  normalizeCountryCode,
  normalizeLocale,
  resolveRequestLocale,
  type Locale,
  type LocaleResolutionSource,
  type RequestLocaleResult,
} from "./locale";
export {
  isLocalizedMap,
  normalizeLocalizedTerms,
  normalizeLocalizedText,
  resolveLocalizedTerms,
  resolveLocalizedText,
  type LocalizedIssue,
  type LocalizedTerms,
  type LocalizedText,
  type VocabIssue,
  type VocabIssueSense,
} from "./localized";
export type { MessageCatalog, MessageKey } from "./messages/zh-CN";

export type TranslationParams = Record<string, string | number>;

export const MESSAGE_CATALOGS: Record<Locale, MessageCatalog> = {
  "zh-CN": zhCN,
  en,
  ja,
};

export function isMessageKey(value: unknown): value is MessageKey {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(zhCN, value);
}

export function translate(locale: Locale, key: MessageKey, params?: TranslationParams): string {
  const catalog = MESSAGE_CATALOGS[locale] ?? MESSAGE_CATALOGS[DEFAULT_LOCALE];
  const template = catalog[key] ?? MESSAGE_CATALOGS[DEFAULT_LOCALE][key];
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match,
  );
}

export class LocalizedError extends Error {
  constructor(
    readonly messageKey: MessageKey,
    readonly params?: TranslationParams,
    fallbackMessage?: string,
  ) {
    super(fallbackMessage ?? translate(DEFAULT_LOCALE, messageKey, params));
    this.name = "LocalizedError";
  }
}

export function formatLocalizedError(locale: Locale, error: unknown, fallbackKey: MessageKey): string {
  if (error instanceof LocalizedError) {
    return translate(locale, error.messageKey, error.params);
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return translate(locale, fallbackKey);
}
