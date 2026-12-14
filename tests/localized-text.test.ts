import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeLocalizedTerms,
  normalizeLocalizedText,
  resolveLocalizedTerms,
  resolveLocalizedText,
  type LocalizedIssue,
} from "../lib/i18n";

test("resolveLocalizedText returns plain strings as-is for legacy cards", () => {
  assert.equal(resolveLocalizedText("旧卡片中文标题", "en"), "旧卡片中文标题");
  assert.equal(resolveLocalizedText("Legacy English", "ja"), "Legacy English");
  assert.equal(resolveLocalizedText(undefined, "en"), "");
});

test("resolveLocalizedText follows active locale -> en -> first available", () => {
  const full = { en: "Cafe", "zh-CN": "咖啡馆", ja: "カフェ" };
  assert.equal(resolveLocalizedText(full, "en"), "Cafe");
  assert.equal(resolveLocalizedText(full, "zh-CN"), "咖啡馆");
  assert.equal(resolveLocalizedText(full, "ja"), "カフェ");

  const enOnly = { en: "Cafe", "zh-CN": "咖啡馆" };
  assert.equal(resolveLocalizedText(enOnly, "ja"), "Cafe");

  const noEn = { "zh-CN": "咖啡馆", ja: "カフェ" };
  assert.equal(resolveLocalizedText(noEn, "en"), "咖啡馆");
});

test("resolveLocalizedTerms resolves arrays and locale maps with fallback", () => {
  assert.deepEqual(resolveLocalizedTerms(["term A", "term B"], "en"), ["term A", "term B"]);
  const map = { en: ["pick up"], "zh-CN": ["买、顺手拿"] };
  assert.deepEqual(resolveLocalizedTerms(map, "zh-CN"), ["买、顺手拿"]);
  assert.deepEqual(resolveLocalizedTerms(map, "ja"), ["pick up"]);
});

test("normalizeLocalizedText validates locale keys and required values", () => {
  const okErrors: LocalizedIssue[] = [];
  const normalized = normalizeLocalizedText(
    { en: "Hello", "zh-CN": "你好", ja: "こんにちは" },
    "data.title",
    okErrors,
    { required: true },
  );
  assert.deepEqual(okErrors, []);
  assert.deepEqual(normalized, { en: "Hello", "zh-CN": "你好", ja: "こんにちは" });

  const badErrors: LocalizedIssue[] = [];
  const rejected = normalizeLocalizedText({ fr: "Bonjour" }, "data.title", badErrors, { required: true });
  assert.equal(rejected, null);
  assert.ok(badErrors.some((issue) => issue.path === "data.title.fr"));

  const emptyErrors: LocalizedIssue[] = [];
  assert.equal(normalizeLocalizedText({}, "data.title", emptyErrors, { required: true }), null);
  assert.ok(emptyErrors.some((issue) => issue.path === "data.title"));
});

test("normalizeLocalizedTerms accepts arrays and locale maps and rejects unknown locales", () => {
  const errors: LocalizedIssue[] = [];
  const valid = normalizeLocalizedTerms({ en: ["a"], ja: ["あ"] }, "transcript.0.terms", errors);
  assert.deepEqual(errors, []);
  assert.deepEqual(valid, { en: ["a"], ja: ["あ"] });

  const bad: LocalizedIssue[] = [];
  const rejected = normalizeLocalizedTerms({ de: ["x"], en: [""] }, "transcript.0.terms", bad);
  assert.equal(rejected, null);
  assert.ok(bad.some((issue) => issue.path === "transcript.0.terms.de"));
  assert.ok(bad.some((issue) => issue.path === "transcript.0.terms.en"));
});
