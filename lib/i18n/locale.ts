export const SUPPORTED_LOCALES = ["en", "zh-CN", "ja"] as const;

export type Locale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "en";

export const LOCALE_LABELS: Record<Locale, string> = {
  "zh-CN": "简体中文",
  en: "English",
  ja: "日本語",
};

export type LocaleResolutionSource = "ip" | "accept-language" | "default";

export type RequestLocaleResult = {
  /** Language the interface provides before a saved choice. */
  locale: Locale;
  /** Language mapped from the entry IP, or from Accept-Language when the country is missing. */
  detectedLocale: Locale | null;
  country: string | null;
  source: LocaleResolutionSource;
};

const COUNTRY_TO_LOCALE: Record<string, Locale> = {
  CN: "zh-CN",
  HK: "zh-CN",
  MO: "zh-CN",
  TW: "zh-CN",
  JP: "ja",
};

const INVALID_COUNTRY_CODES = new Set(["XX", "T1"]);

export function isSupportedLocale(value: unknown): value is Locale {
  return typeof value === "string" && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

export function normalizeLocale(value: unknown): Locale | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase().replace(/_/g, "-");
  if (lower === "zh" || lower.startsWith("zh-")) return "zh-CN";
  if (lower === "en" || lower.startsWith("en-")) return "en";
  if (lower === "ja" || lower.startsWith("ja-")) return "ja";
  return null;
}

export function normalizeCountryCode(value: string | null | undefined): string | null {
  if (!value) return null;
  const code = value.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code) || INVALID_COUNTRY_CODES.has(code)) return null;
  return code;
}

export function localeFromCountry(country: string | null | undefined): Locale | null {
  const code = normalizeCountryCode(country);
  if (!code) return null;
  return COUNTRY_TO_LOCALE[code] ?? "en";
}

export function localeFromAcceptLanguage(header: string | null | undefined): Locale | null {
  if (!header) return null;
  const candidates = header
    .split(",")
    .map((entry, index) => {
      const [tagPart, ...params] = entry.trim().split(";");
      let q = 1;
      for (const param of params) {
        const [k, v] = param.trim().split("=");
        if (k?.toLowerCase() === "q" && v) {
          const parsed = Number.parseFloat(v);
          if (Number.isFinite(parsed)) q = parsed;
        }
      }
      return { tag: tagPart?.trim() ?? "", q, index };
    })
    .filter((item) => item.tag.length > 0 && item.q > 0)
    .sort((a, b) => (b.q !== a.q ? b.q - a.q : a.index - b.index));

  for (const candidate of candidates) {
    const matched = normalizeLocale(candidate.tag);
    if (matched) return matched;
  }
  return null;
}

export function extractRequestCountry(request: Request): string | null {
  const cfCountry = (request as Request & { cf?: { country?: unknown } }).cf?.country;
  const candidates = [
    request.headers.get("x-vercel-ip-country"),
    request.headers.get("cf-ipcountry"),
    typeof cfCountry === "string" ? cfCountry : null,
  ];
  for (const candidate of candidates) {
    const normalized = normalizeCountryCode(candidate);
    if (normalized) return normalized;
  }
  return null;
}

export function resolveRequestLocale(request: Request): RequestLocaleResult {
  const country = extractRequestCountry(request);
  if (country) {
    const byIp = localeFromCountry(country);
    if (byIp) {
      return { locale: DEFAULT_LOCALE, detectedLocale: byIp, country, source: "ip" };
    }
  }
  const byHeader = localeFromAcceptLanguage(request.headers.get("accept-language"));
  if (byHeader) {
    return { locale: DEFAULT_LOCALE, detectedLocale: byHeader, country: null, source: "accept-language" };
  }
  return { locale: DEFAULT_LOCALE, detectedLocale: null, country: null, source: "default" };
}
