import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_LOCALE,
  LocalizedError,
  MESSAGE_CATALOGS,
  SUPPORTED_LOCALES,
  formatLocalizedError,
  localeFromAcceptLanguage,
  localeFromCountry,
  normalizeCountryCode,
  normalizeLocale,
  resolveRequestLocale,
  translate,
  type MessageKey,
} from "../lib/i18n";
import { withCors } from "../worker/src/http";
import worker from "../worker/src/index";

function placeholders(template: string): string[] {
  return [...template.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
}

describe("i18n message catalogs", () => {
  it("defines every message key with non-empty text and matching placeholders across locales", () => {
    const baseKeys = Object.keys(MESSAGE_CATALOGS["zh-CN"]) as MessageKey[];
    assert.ok(baseKeys.length > 0);

    for (const locale of SUPPORTED_LOCALES) {
      const catalog = MESSAGE_CATALOGS[locale];
      assert.deepEqual(Object.keys(catalog).sort(), [...baseKeys].sort());
      for (const key of baseKeys) {
        assert.equal(typeof catalog[key], "string");
        assert.ok(catalog[key].trim().length > 0, `${locale}.${key} should not be empty`);
        assert.deepEqual(
          placeholders(catalog[key]),
          placeholders(MESSAGE_CATALOGS["zh-CN"][key]),
          `Placeholder mismatch for ${locale}.${key}`,
        );
      }
    }
  });

  it("interpolates variables and formats LocalizedError in the active locale", () => {
    assert.equal(translate("zh-CN", "listening.sentenceProgress", { current: 2, total: 5 }), "第 2/5 句");
    assert.equal(translate("en", "listening.sentenceProgress", { current: 2, total: 5 }), "Sentence 2/5");
    assert.equal(translate("ja", "listening.sentenceProgress", { current: 2, total: 5 }), "2/5 文目");

    const err = new LocalizedError("errors.privateLoadFailed", { status: 503 });
    assert.equal(formatLocalizedError("zh-CN", err, "errors.feedLoadFailed"), "私人池加载失败 (503)");
    assert.equal(formatLocalizedError("en", err, "errors.feedLoadFailed"), "Failed to load private pool (503)");
    assert.equal(formatLocalizedError("ja", err, "errors.feedLoadFailed"), "プライベートプールの読み込みに失敗しました (503)");
  });
});

describe("locale normalization and country mapping", () => {
  it("normalizes common language tags", () => {
    assert.equal(normalizeLocale("zh-CN"), "zh-CN");
    assert.equal(normalizeLocale("zh_TW"), "zh-CN");
    assert.equal(normalizeLocale("zh-Hans"), "zh-CN");
    assert.equal(normalizeLocale("en-US"), "en");
    assert.equal(normalizeLocale("ja-JP"), "ja");
    assert.equal(normalizeLocale("fr-FR"), null);
    assert.equal(normalizeLocale(""), null);
  });

  it("maps entry IP country codes to supported locales", () => {
    assert.equal(localeFromCountry("CN"), "zh-CN");
    assert.equal(localeFromCountry("hk"), "zh-CN");
    assert.equal(localeFromCountry("TW"), "zh-CN");
    assert.equal(localeFromCountry("JP"), "ja");
    assert.equal(localeFromCountry("US"), "en");
    assert.equal(localeFromCountry("GB"), "en");
    assert.equal(localeFromCountry("DE"), "en");
    assert.equal(localeFromCountry("XX"), null);
    assert.equal(localeFromCountry("T1"), null);
    assert.equal(normalizeCountryCode("invalid"), null);
  });

  it("parses Accept-Language by quality factor", () => {
    assert.equal(localeFromAcceptLanguage("fr-FR,fr;q=0.9,ja;q=0.8,en;q=0.7"), "ja");
    assert.equal(localeFromAcceptLanguage("en-US;q=0.5,zh-CN;q=0.9"), "zh-CN");
    assert.equal(localeFromAcceptLanguage("de-DE,fr-FR;q=0.8"), null);
  });
});

describe("entry IP guest locale resolution", () => {
  it("prefers x-vercel-ip-country over cf-ipcountry when proxied through Vercel", () => {
    const req = new Request("https://api.listenfeed.online/locale", {
      headers: {
        "x-vercel-ip-country": "CN",
        "cf-ipcountry": "US",
        "accept-language": "en-US,en;q=0.9",
      },
    });
    assert.deepEqual(resolveRequestLocale(req), {
      locale: "en",
      detectedLocale: "zh-CN",
      country: "CN",
      source: "ip",
    });
  });

  it("uses cf-ipcountry or request.cf.country on direct Worker requests", () => {
    const byHeader = new Request("https://api.listenfeed.online/locale", {
      headers: { "cf-ipcountry": "JP" },
    });
    assert.deepEqual(resolveRequestLocale(byHeader), {
      locale: "en",
      detectedLocale: "ja",
      country: "JP",
      source: "ip",
    });

    const byCf = new Request("https://api.listenfeed.online/locale");
    Object.defineProperty(byCf, "cf", { value: { country: "US" } });
    assert.deepEqual(resolveRequestLocale(byCf), {
      locale: "en",
      detectedLocale: "en",
      country: "US",
      source: "ip",
    });
  });

  it("falls back to Accept-Language and then default when entry IP country is unavailable", () => {
    const reqWithHeader = new Request("https://api.listenfeed.online/locale", {
      headers: {
        "cf-ipcountry": "XX",
        "accept-language": "zh-CN,zh;q=0.9",
      },
    });
    assert.deepEqual(resolveRequestLocale(reqWithHeader), {
      locale: "en",
      detectedLocale: "zh-CN",
      country: null,
      source: "accept-language",
    });

    const reqDefault = new Request("https://api.listenfeed.online/locale");
    assert.deepEqual(resolveRequestLocale(reqDefault), {
      locale: DEFAULT_LOCALE,
      detectedLocale: null,
      country: null,
      source: "default",
    });
  });
});

describe("worker /locale endpoint and CORS", () => {
  it("serves GET /locale with entry IP detection and no-store cache headers", async () => {
    const req = new Request("https://api.listenfeed.online/locale", {
      headers: {
        Origin: "https://listenfeed.online",
        "x-vercel-ip-country": "JP",
      },
    });
    const res = await worker.fetch(req, {} as Env, {} as ExecutionContext);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), "https://listenfeed.online");
    assert.match(res.headers.get("Vary") ?? "", /X-Vercel-IP-Country/);
    assert.match(res.headers.get("Vary") ?? "", /Origin/);
    assert.deepEqual(await res.json(), {
      locale: "en",
      detectedLocale: "ja",
      country: "JP",
      source: "ip",
    });
  });

  it("allows PATCH in CORS methods for saving account preferences", () => {
    const res = withCors(new Response("ok"), "https://listenfeed.online");
    assert.match(res.headers.get("Access-Control-Allow-Methods") ?? "", /\bPATCH\b/);
  });
});
