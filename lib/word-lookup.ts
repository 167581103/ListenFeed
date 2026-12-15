import {
  normalizeLocalizedText,
  resolveLocalizedText,
  type Locale,
  type LocalizedIssue,
  type LocalizedText,
} from "./i18n";

export const POS_CODES = [
  "v5u",
  "v5k",
  "v5k-s",
  "v5g",
  "v5s",
  "v5t",
  "v5n",
  "v5b",
  "v5m",
  "v5r",
  "v1",
  "vk",
  "vs",
  "adj-i",
  "adj-na",
  "verb",
  "adjective",
  "noun",
  "adverb",
  "particle",
  "conjunction",
  "interjection",
  "expression",
] as const;

export type PosCode = (typeof POS_CODES)[number];

export const JAPANESE_VERB_FORMS = [
  "dict",
  "masu",
  "te",
  "ta",
  "nai",
  "potential",
  "ba",
  "volitional",
] as const;

export const JAPANESE_ADJ_I_FORMS = [
  "dict",
  "ku",
  "kute",
  "katta",
  "kunai",
  "kereba",
] as const;

export const JAPANESE_ADJ_NA_FORMS = [
  "dict",
  "na_rentai",
  "na_de",
  "na_ni",
  "na_da",
  "na_datta",
  "na_janai",
] as const;

export const GENERAL_VERB_FORMS = [
  "base",
  "third_singular",
  "past",
  "past_participle",
  "present_participle",
] as const;

export const GENERAL_ADJ_FORMS = [
  "base",
  "comparative",
  "superlative",
] as const;

export const FORM_IDS = [
  ...JAPANESE_VERB_FORMS,
  ...JAPANESE_ADJ_I_FORMS.slice(1),
  ...JAPANESE_ADJ_NA_FORMS.slice(1),
  ...GENERAL_VERB_FORMS,
  ...GENERAL_ADJ_FORMS.slice(1),
] as const;

export type FormId = (typeof FORM_IDS)[number];

export type FormOverride = {
  id: FormId;
  surface: string;
};

export type TextToken = {
  text: string;
  ref?: string;
  clickable?: boolean;
  formId?: FormId;
  senseIndex?: number;
};

export type GlossaryEntry = {
  lemma: string;
  reading?: string;
  pos: PosCode;
  senses: LocalizedText[];
  forms?: FormOverride[];
  key?: string;
};

export type GlossaryMap = Record<string, GlossaryEntry>;

export type ConjugationTag = {
  id: FormId;
  surface: string;
};

export type RankedSense = {
  sense: LocalizedText;
  isActive: boolean;
  originalIndex: number;
};

export type ExternalDictionary = {
  name: string;
  url: string;
};

const POS_CODE_SET = new Set<string>(POS_CODES);
const FORM_ID_SET = new Set<string>(FORM_IDS);
const JP_VERB_POS_SET = new Set<PosCode>([
  "v5u",
  "v5k",
  "v5k-s",
  "v5g",
  "v5s",
  "v5t",
  "v5n",
  "v5b",
  "v5m",
  "v5r",
  "v1",
  "vk",
  "vs",
]);

const POS_LABELS: Record<PosCode, Record<Locale, string>> = {
  v5u: { "zh-CN": "五段动词", en: "godan verb", ja: "五段動詞" },
  v5k: { "zh-CN": "五段动词", en: "godan verb", ja: "五段動詞" },
  "v5k-s": { "zh-CN": "五段动词", en: "godan verb", ja: "五段動詞" },
  v5g: { "zh-CN": "五段动词", en: "godan verb", ja: "五段動詞" },
  v5s: { "zh-CN": "五段动词", en: "godan verb", ja: "五段動詞" },
  v5t: { "zh-CN": "五段动词", en: "godan verb", ja: "五段動詞" },
  v5n: { "zh-CN": "五段动词", en: "godan verb", ja: "五段動詞" },
  v5b: { "zh-CN": "五段动词", en: "godan verb", ja: "五段動詞" },
  v5m: { "zh-CN": "五段动词", en: "godan verb", ja: "五段動詞" },
  v5r: { "zh-CN": "五段动词", en: "godan verb", ja: "五段動詞" },
  v1: { "zh-CN": "一段动词", en: "ichidan verb", ja: "一段動詞" },
  vk: { "zh-CN": "カ变动词", en: "kuru verb", ja: "カ変動詞" },
  vs: { "zh-CN": "サ变动词", en: "suru verb", ja: "サ変動詞" },
  "adj-i": { "zh-CN": "い形容词", en: "i-adjective", ja: "い形容詞" },
  "adj-na": { "zh-CN": "な形容词", en: "na-adjective", ja: "な形容詞" },
  verb: { "zh-CN": "动词", en: "verb", ja: "動詞" },
  adjective: { "zh-CN": "形容词", en: "adjective", ja: "形容詞" },
  noun: { "zh-CN": "名词", en: "noun", ja: "名詞" },
  adverb: { "zh-CN": "副词", en: "adverb", ja: "副詞" },
  particle: { "zh-CN": "助词", en: "particle", ja: "助詞" },
  conjunction: { "zh-CN": "接续词", en: "conjunction", ja: "接続詞" },
  interjection: { "zh-CN": "感叹词", en: "interjection", ja: "感動詞" },
  expression: { "zh-CN": "惯用语", en: "expression", ja: "表現" },
};

const FORM_LABELS: Record<FormId, Record<Locale, string>> = {
  dict: { "zh-CN": "辞书形", en: "dict", ja: "辞書形" },
  masu: { "zh-CN": "ます形", en: "masu", ja: "ます形" },
  te: { "zh-CN": "て形", en: "te", ja: "て形" },
  ta: { "zh-CN": "た形", en: "ta", ja: "た形" },
  nai: { "zh-CN": "ない形", en: "nai", ja: "ない形" },
  potential: { "zh-CN": "可能形", en: "potential", ja: "可能形" },
  ba: { "zh-CN": "ば形", en: "ba", ja: "ば形" },
  volitional: { "zh-CN": "意向形", en: "volitional", ja: "意向形" },
  ku: { "zh-CN": "く形", en: "ku", ja: "く形" },
  kute: { "zh-CN": "くて形", en: "kute", ja: "くて形" },
  katta: { "zh-CN": "かった", en: "past", ja: "かった" },
  kunai: { "zh-CN": "くない", en: "negative", ja: "くない" },
  kereba: { "zh-CN": "ければ", en: "conditional", ja: "ければ" },
  na_rentai: { "zh-CN": "连体形", en: "attributive", ja: "連体形" },
  na_de: { "zh-CN": "で形", en: "de-form", ja: "で形" },
  na_ni: { "zh-CN": "副词形", en: "adverbial", ja: "に形" },
  na_da: { "zh-CN": "断定", en: "plain", ja: "だ" },
  na_datta: { "zh-CN": "过去", en: "past", ja: "だった" },
  na_janai: { "zh-CN": "否定", en: "negative", ja: "じゃない" },
  base: { "zh-CN": "原形", en: "base", ja: "原形" },
  third_singular: { "zh-CN": "三单", en: "3rd sg.", ja: "三単現" },
  past: { "zh-CN": "过去式", en: "past", ja: "過去形" },
  past_participle: { "zh-CN": "过去分词", en: "past part.", ja: "過去分詞" },
  present_participle: { "zh-CN": "现在分词", en: "pres. part.", ja: "現在分詞" },
  comparative: { "zh-CN": "比较级", en: "comparative", ja: "比較級" },
  superlative: { "zh-CN": "最高级", en: "superlative", ja: "最上級" },
};

const NA_STEM_LABEL: Record<Locale, string> = {
  "zh-CN": "词干",
  en: "stem",
  ja: "語幹",
};

export function isPosCode(value: unknown): value is PosCode {
  return typeof value === "string" && POS_CODE_SET.has(value);
}

export function isFormId(value: unknown): value is FormId {
  return typeof value === "string" && FORM_ID_SET.has(value);
}

export function resolvePosLabel(pos: PosCode, locale: Locale): string {
  return resolveLocalizedText(POS_LABELS[pos], locale);
}

export function resolveFormLabel(formId: FormId, pos: PosCode, locale: Locale): string {
  if (formId === "dict" && pos === "adj-na") {
    return resolveLocalizedText(NA_STEM_LABEL, locale);
  }
  return resolveLocalizedText(FORM_LABELS[formId], locale);
}

export function allowedFormIdsForPos(pos: PosCode): readonly FormId[] {
  if (JP_VERB_POS_SET.has(pos)) return JAPANESE_VERB_FORMS;
  if (pos === "adj-i") return JAPANESE_ADJ_I_FORMS;
  if (pos === "adj-na") return JAPANESE_ADJ_NA_FORMS;
  if (pos === "verb") return GENERAL_VERB_FORMS;
  if (pos === "adjective") return GENERAL_ADJ_FORMS;
  return [];
}

export function isTokenClickable(token: TextToken, glossary?: GlossaryMap): boolean {
  if (token.clickable === false) return false;
  return Boolean(token.ref && glossary && glossary[token.ref]);
}

export function deriveVocabKey(language: string | undefined, entry: GlossaryEntry): string {
  if (entry.key) return entry.key;
  const lang = (language ?? "").trim().toLowerCase();
  return `${lang}:${entry.lemma}:${entry.reading ?? ""}`;
}

export function buildConjugations(entry: GlossaryEntry): ConjugationTag[] {
  const generated = generateJapaneseConjugations(entry);
  if (!entry.forms || entry.forms.length === 0) return generated;
  if (generated.length === 0) {
    const order = allowedFormIdsForPos(entry.pos);
    if (order.length === 0) {
      return entry.forms.map((item) => ({ id: item.id, surface: item.surface }));
    }
    const byId = new Map(entry.forms.map((item) => [item.id, item.surface]));
    const ordered: ConjugationTag[] = [];
    for (const id of order) {
      const surface = byId.get(id);
      if (surface) ordered.push({ id, surface });
    }
    for (const item of entry.forms) {
      if (!ordered.some((tag) => tag.id === item.id)) {
        ordered.push({ id: item.id, surface: item.surface });
      }
    }
    return ordered;
  }

  const overrides = new Map(entry.forms.map((item) => [item.id, item.surface]));
  return generated.map((tag) => ({
    id: tag.id,
    surface: overrides.get(tag.id) ?? tag.surface,
  }));
}

export function orderConjugations(tags: ConjugationTag[], activeFormId?: FormId): ConjugationTag[] {
  if (tags.length === 0 || !activeFormId) return tags;
  const index = tags.findIndex((tag) => tag.id === activeFormId);
  if (index <= 0) return tags;
  return [tags[index], ...tags.slice(0, index), ...tags.slice(index + 1)];
}

export function orderSenses(senses: LocalizedText[], senseIndex = 0): RankedSense[] {
  if (senses.length === 0) return [];
  const safeIndex =
    Number.isInteger(senseIndex) && senseIndex >= 0 && senseIndex < senses.length ? senseIndex : 0;
  const items: RankedSense[] = senses.map((sense, index) => ({
    sense,
    isActive: index === safeIndex,
    originalIndex: index,
  }));
  if (safeIndex === 0) return items;
  return [items[safeIndex], ...items.slice(0, safeIndex), ...items.slice(safeIndex + 1)];
}

export function resolveExternalDictionary(
  lemma: string,
  language: string | undefined,
  translationLocale: Locale,
): ExternalDictionary {
  const query = encodeURIComponent(lemma);
  const lang = (language ?? "").trim().toLowerCase();
  const isJapanese = lang === "ja" || (lang === "" && /[\u3040-\u30ff\u4e00-\u9faf]/.test(lemma));
  if (isJapanese) {
    if (translationLocale === "zh-CN") {
      return { name: "MOJi辞書", url: `https://www.mojidict.com/searchText/${query}` };
    }
    if (translationLocale === "ja") {
      return { name: "Weblio", url: `https://www.weblio.jp/content/${query}` };
    }
    return { name: "Jisho", url: `https://jisho.org/search/${query}` };
  }
  if (lang === "en") {
    if (translationLocale === "zh-CN") {
      return {
        name: "Cambridge",
        url: `https://dictionary.cambridge.org/dictionary/english-chinese-simplified/${query}`,
      };
    }
    if (translationLocale === "ja") {
      return { name: "Weblio", url: `https://ejje.weblio.jp/content/${query}` };
    }
    return {
      name: "Cambridge",
      url: `https://dictionary.cambridge.org/dictionary/english/${query}`,
    };
  }
  return { name: "Wiktionary", url: `https://en.wiktionary.org/wiki/${query}` };
}

export function normalizeGlossary(
  value: unknown,
  path: string,
  errors: LocalizedIssue[],
): GlossaryMap | undefined | null {
  if (value == null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) {
    errors.push({ path, message: "glossary must be an object keyed by entry id" });
    return null;
  }
  const raw = value as Record<string, unknown>;
  const entries = Object.entries(raw);
  const result: GlossaryMap = {};
  let failed = false;

  for (const [id, item] of entries) {
    const entryPath = `${path}.${id}`;
    if (id.trim() === "") {
      errors.push({ path: entryPath, message: "glossary key must be non-empty" });
      failed = true;
      continue;
    }
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      errors.push({ path: entryPath, message: "glossary entry must be an object" });
      failed = true;
      continue;
    }
    const row = item as Record<string, unknown>;
    let entryFailed = false;

    const lemma = typeof row.lemma === "string" ? row.lemma.trim() : "";
    if (!lemma) {
      errors.push({ path: `${entryPath}.lemma`, message: "lemma must be a non-empty string" });
      entryFailed = true;
    }

    let reading: string | undefined;
    if (row.reading != null) {
      if (typeof row.reading !== "string" || row.reading.trim() === "") {
        errors.push({ path: `${entryPath}.reading`, message: "reading must be a non-empty string" });
        entryFailed = true;
      } else {
        reading = row.reading.trim();
      }
    }

    if (!isPosCode(row.pos)) {
      errors.push({ path: `${entryPath}.pos`, message: `pos must be one of ${POS_CODES.join(", ")}` });
      entryFailed = true;
    }

    const senses: LocalizedText[] = [];
    if (!Array.isArray(row.senses) || row.senses.length === 0) {
      errors.push({ path: `${entryPath}.senses`, message: "senses must be a non-empty array" });
      entryFailed = true;
    } else {
      for (const [index, sense] of row.senses.entries()) {
        const parsed = normalizeLocalizedText(sense, `${entryPath}.senses.${index}`, errors, {
          required: true,
        });
        if (parsed == null) entryFailed = true;
        else senses.push(parsed);
      }
    }

    let forms: FormOverride[] | undefined;
    if (row.forms != null) {
      if (!Array.isArray(row.forms)) {
        errors.push({ path: `${entryPath}.forms`, message: "forms must be an array" });
        entryFailed = true;
      } else {
        const seen = new Set<FormId>();
        const parsedForms: FormOverride[] = [];
        for (const [index, form] of row.forms.entries()) {
          const formPath = `${entryPath}.forms.${index}`;
          if (!form || typeof form !== "object" || Array.isArray(form)) {
            errors.push({ path: formPath, message: "form entry must be an object" });
            entryFailed = true;
            continue;
          }
          const formRow = form as Record<string, unknown>;
          if (!isFormId(formRow.id)) {
            errors.push({ path: `${formPath}.id`, message: "invalid form id" });
            entryFailed = true;
            continue;
          }
          if (seen.has(formRow.id)) {
            errors.push({ path: `${formPath}.id`, message: `duplicate form id "${formRow.id}"` });
            entryFailed = true;
            continue;
          }
          if (typeof formRow.surface !== "string" || formRow.surface.trim() === "") {
            errors.push({ path: `${formPath}.surface`, message: "surface must be a non-empty string" });
            entryFailed = true;
            continue;
          }
          seen.add(formRow.id);
          parsedForms.push({ id: formRow.id, surface: formRow.surface });
        }
        if (parsedForms.length > 0) forms = parsedForms;
      }
    }

    let key: string | undefined;
    if (row.key != null) {
      if (typeof row.key !== "string" || row.key.trim() === "") {
        errors.push({ path: `${entryPath}.key`, message: "key must be a non-empty string" });
        entryFailed = true;
      } else {
        key = row.key.trim();
      }
    }

    if (entryFailed || !isPosCode(row.pos)) {
      failed = true;
      continue;
    }

    result[id] = {
      lemma,
      ...(reading !== undefined ? { reading } : {}),
      pos: row.pos,
      senses,
      ...(forms !== undefined ? { forms } : {}),
      ...(key !== undefined ? { key } : {}),
    };
  }

  if (failed) return null;
  return Object.keys(result).length > 0 ? result : undefined;
}

export function normalizeTokens(
  value: unknown,
  lineText: string,
  path: string,
  errors: LocalizedIssue[],
): TextToken[] | undefined | null {
  if (value == null) return undefined;
  if (!Array.isArray(value) || value.length === 0) {
    errors.push({ path, message: "tokens must be a non-empty array when provided" });
    return null;
  }

  const tokens: TextToken[] = [];
  let failed = false;

  for (const [index, item] of value.entries()) {
    const tokenPath = `${path}.${index}`;
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      errors.push({ path: tokenPath, message: "token must be an object" });
      failed = true;
      continue;
    }
    const row = item as Record<string, unknown>;
    let tokenFailed = false;

    if (typeof row.text !== "string" || row.text.length === 0) {
      errors.push({ path: `${tokenPath}.text`, message: "text must be a non-empty string" });
      tokenFailed = true;
    }

    let ref: string | undefined;
    if (row.ref != null) {
      if (typeof row.ref !== "string" || row.ref.trim() === "") {
        errors.push({ path: `${tokenPath}.ref`, message: "ref must be a non-empty string" });
        tokenFailed = true;
      } else {
        ref = row.ref.trim();
      }
    }

    let clickable: boolean | undefined;
    if (row.clickable != null) {
      if (typeof row.clickable !== "boolean") {
        errors.push({ path: `${tokenPath}.clickable`, message: "clickable must be a boolean" });
        tokenFailed = true;
      } else {
        clickable = row.clickable;
      }
    }

    let formId: FormId | undefined;
    if (row.formId != null) {
      if (!isFormId(row.formId)) {
        errors.push({ path: `${tokenPath}.formId`, message: "invalid formId" });
        tokenFailed = true;
      } else if (!ref) {
        errors.push({ path: `${tokenPath}.formId`, message: "formId requires ref" });
        tokenFailed = true;
      } else {
        formId = row.formId;
      }
    }

    let senseIndex: number | undefined;
    if (row.senseIndex != null) {
      if (typeof row.senseIndex !== "number" || !Number.isInteger(row.senseIndex) || row.senseIndex < 0) {
        errors.push({ path: `${tokenPath}.senseIndex`, message: "senseIndex must be a non-negative integer" });
        tokenFailed = true;
      } else if (!ref) {
        errors.push({ path: `${tokenPath}.senseIndex`, message: "senseIndex requires ref" });
        tokenFailed = true;
      } else {
        senseIndex = row.senseIndex;
      }
    }

    if (tokenFailed || typeof row.text !== "string") {
      failed = true;
      continue;
    }

    tokens.push({
      text: row.text,
      ...(ref !== undefined ? { ref } : {}),
      ...(clickable !== undefined ? { clickable } : {}),
      ...(formId !== undefined ? { formId } : {}),
      ...(senseIndex !== undefined ? { senseIndex } : {}),
    });
  }

  if (failed) return null;

  const joined = tokens.map((token) => token.text).join("");
  if (joined !== lineText) {
    errors.push({
      path,
      message: "concatenated token text must exactly equal the sentence line",
    });
    return null;
  }

  return tokens;
}

export function validateTokenGlossaryRefs(
  tokens: TextToken[] | undefined,
  glossary: GlossaryMap | undefined,
  path: string,
  errors: LocalizedIssue[],
): void {
  if (!tokens) return;
  for (const [index, token] of tokens.entries()) {
    if (!token.ref) continue;
    const tokenPath = `${path}.${index}`;
    const entry = glossary?.[token.ref];
    if (!entry) {
      errors.push({
        path: `${tokenPath}.ref`,
        message: `glossary entry "${token.ref}" does not exist`,
      });
      continue;
    }
    if (token.senseIndex != null && token.senseIndex >= entry.senses.length) {
      errors.push({
        path: `${tokenPath}.senseIndex`,
        message: `senseIndex must be less than glossary.${token.ref}.senses length (${entry.senses.length})`,
      });
    }
    if (token.formId != null) {
      const available = new Set<FormId>(allowedFormIdsForPos(entry.pos));
      for (const override of entry.forms ?? []) available.add(override.id);
      if (!available.has(token.formId)) {
        errors.push({
          path: `${tokenPath}.formId`,
          message: `formId "${token.formId}" is not valid for pos "${entry.pos}"`,
        });
      }
    }
  }
}

function generateJapaneseConjugations(entry: GlossaryEntry): ConjugationTag[] {
  const { lemma, pos } = entry;

  if (pos === "v1" && lemma.endsWith("る")) {
    const stem = lemma.slice(0, -1);
    return [
      { id: "dict", surface: lemma },
      { id: "masu", surface: `${stem}ます` },
      { id: "te", surface: `${stem}て` },
      { id: "ta", surface: `${stem}た` },
      { id: "nai", surface: `${stem}ない` },
      { id: "potential", surface: `${stem}られる` },
      { id: "ba", surface: `${stem}れば` },
      { id: "volitional", surface: `${stem}よう` },
    ];
  }

  if (pos === "vk") {
    if (lemma.endsWith("来る")) {
      const prefix = lemma.slice(0, -2);
      return [
        { id: "dict", surface: lemma },
        { id: "masu", surface: `${prefix}来ます` },
        { id: "te", surface: `${prefix}来て` },
        { id: "ta", surface: `${prefix}来た` },
        { id: "nai", surface: `${prefix}来ない` },
        { id: "potential", surface: `${prefix}来られる` },
        { id: "ba", surface: `${prefix}来れば` },
        { id: "volitional", surface: `${prefix}来よう` },
      ];
    }
    if (lemma.endsWith("くる")) {
      const prefix = lemma.slice(0, -2);
      return [
        { id: "dict", surface: lemma },
        { id: "masu", surface: `${prefix}きます` },
        { id: "te", surface: `${prefix}きて` },
        { id: "ta", surface: `${prefix}きた` },
        { id: "nai", surface: `${prefix}こない` },
        { id: "potential", surface: `${prefix}こられる` },
        { id: "ba", surface: `${prefix}くれば` },
        { id: "volitional", surface: `${prefix}こよう` },
      ];
    }
    return [];
  }

  if (pos === "vs" && lemma.endsWith("する")) {
    const prefix = lemma.slice(0, -2);
    return [
      { id: "dict", surface: lemma },
      { id: "masu", surface: `${prefix}します` },
      { id: "te", surface: `${prefix}して` },
      { id: "ta", surface: `${prefix}した` },
      { id: "nai", surface: `${prefix}しない` },
      { id: "potential", surface: `${prefix}できる` },
      { id: "ba", surface: `${prefix}すれば` },
      { id: "volitional", surface: `${prefix}しよう` },
    ];
  }

  const godanTable: Record<
    string,
    { ending: string; i: string; te: string; ta: string; a: string; e: string; o: string }
  > = {
    v5u: { ending: "う", i: "い", te: "って", ta: "った", a: "わ", e: "え", o: "お" },
    v5k: { ending: "く", i: "き", te: "いて", ta: "いた", a: "か", e: "け", o: "こ" },
    "v5k-s": { ending: "く", i: "き", te: "って", ta: "った", a: "か", e: "け", o: "こ" },
    v5g: { ending: "ぐ", i: "ぎ", te: "いで", ta: "いだ", a: "が", e: "げ", o: "ご" },
    v5s: { ending: "す", i: "し", te: "して", ta: "した", a: "さ", e: "せ", o: "そ" },
    v5t: { ending: "つ", i: "ち", te: "って", ta: "った", a: "た", e: "て", o: "と" },
    v5n: { ending: "ぬ", i: "に", te: "んで", ta: "んだ", a: "な", e: "ね", o: "の" },
    v5b: { ending: "ぶ", i: "び", te: "んで", ta: "んだ", a: "ば", e: "べ", o: "ぼ" },
    v5m: { ending: "む", i: "み", te: "んで", ta: "んだ", a: "ま", e: "め", o: "も" },
    v5r: { ending: "る", i: "り", te: "って", ta: "った", a: "ら", e: "れ", o: "ろ" },
  };

  const godan = godanTable[pos];
  if (godan && lemma.endsWith(godan.ending)) {
    const stem = lemma.slice(0, -1);
    const naiSurface = pos === "v5r" && (lemma === "ある" || lemma === "有る") ? "ない" : `${stem}${godan.a}ない`;
    return [
      { id: "dict", surface: lemma },
      { id: "masu", surface: `${stem}${godan.i}ます` },
      { id: "te", surface: `${stem}${godan.te}` },
      { id: "ta", surface: `${stem}${godan.ta}` },
      { id: "nai", surface: naiSurface },
      { id: "potential", surface: `${stem}${godan.e}る` },
      { id: "ba", surface: `${stem}${godan.e}ば` },
      { id: "volitional", surface: `${stem}${godan.o}う` },
    ];
  }

  if (pos === "adj-i" && lemma.endsWith("い")) {
    const stem = lemma === "いい" ? "よ" : lemma.slice(0, -1);
    return [
      { id: "dict", surface: lemma },
      { id: "ku", surface: `${stem}く` },
      { id: "kute", surface: `${stem}くて` },
      { id: "katta", surface: `${stem}かった` },
      { id: "kunai", surface: `${stem}くない` },
      { id: "kereba", surface: `${stem}ければ` },
    ];
  }

  if (pos === "adj-na") {
    const stem = lemma.endsWith("な") && lemma.length > 1 ? lemma.slice(0, -1) : lemma;
    return [
      { id: "dict", surface: stem },
      { id: "na_rentai", surface: `${stem}な` },
      { id: "na_de", surface: `${stem}で` },
      { id: "na_ni", surface: `${stem}に` },
      { id: "na_da", surface: `${stem}だ` },
      { id: "na_datta", surface: `${stem}だった` },
      { id: "na_janai", surface: `${stem}じゃない` },
    ];
  }

  return [];
}
