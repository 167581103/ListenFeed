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
  "passive",
  "causative",
  "causative_passive",
  "imperative",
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
  /** Hiragana or katakana pronunciation of this token in this sentence. */
  reading?: string;
  clickable?: boolean;
  formId?: FormId;
  /** Ordered pure inflection chain for compound forms, e.g. ["passive", "te"] for 言われて. */
  formChain?: FormId[];
  senseIndex?: number;
};

export type GlossarySense =
  | LocalizedText
  | (Partial<Record<Locale, string>> & { spellings: string[] });

export type GlossaryEntry = {
  lemma: string;
  reading?: string;
  pos: PosCode;
  senses: GlossarySense[];
  forms?: FormOverride[];
  key?: string;
  vocabId?: string;
  homonymId?: number;
  externalRef?: string;
};

export type GlossaryMap = Record<string, GlossaryEntry>;

export type ConjugationTag = {
  id: FormId;
  surface: string;
};

export type RankedSense = {
  sense: GlossarySense;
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
  passive: { "zh-CN": "被动形", en: "passive", ja: "受身形" },
  causative: { "zh-CN": "使役形", en: "causative", ja: "使役形" },
  causative_passive: { "zh-CN": "使役被动形", en: "causative-passive", ja: "使役受身形" },
  imperative: { "zh-CN": "命令形", en: "imperative", ja: "命令形" },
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

export function resolveFormChainLabel(
  chain: readonly FormId[],
  pos: PosCode,
  locale: Locale,
): string {
  if (chain.length === 0) return "";
  if (chain.length === 1) return resolveFormLabel(chain[0], pos, locale);
  const parts = chain.map((id, index) => {
    const label = resolveFormLabel(id, pos, locale);
    if (index < chain.length - 1 && (locale === "zh-CN" || locale === "ja") && label.endsWith("形")) {
      return label.slice(0, -1);
    }
    return label;
  });
  return parts.join(locale === "ja" ? "・" : " · ");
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

const VOCAB_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeLanguageCode(language: string | undefined): string {
  const normalized = (language ?? "").trim().toLowerCase();
  return normalized === "" ? "und" : normalized;
}

export function normalizeHomonymId(homonymId: number | undefined): number {
  if (typeof homonymId !== "number" || !Number.isInteger(homonymId) || homonymId < 0) return 0;
  return homonymId;
}

export function deriveVocabKey(
  language: string | undefined,
  entry: Pick<GlossaryEntry, "lemma" | "reading" | "pos" | "homonymId" | "key">,
  options?: { ignoreExistingKey?: boolean },
): string {
  if (!options?.ignoreExistingKey && entry.key) return entry.key;
  const lang = normalizeLanguageCode(language);
  const lemma = entry.lemma.trim();
  const reading = (entry.reading ?? "").trim();
  const homonymId = normalizeHomonymId(entry.homonymId);
  const base = `${lang}:${lemma}:${reading}:${entry.pos}`;
  return homonymId > 0 ? `${base}#${homonymId}` : base;
}

export function mergeVocabSenses(
  existing: GlossarySense[],
  incoming: GlossarySense[],
): { senses: GlossarySense[]; indexMap: number[]; changed: boolean } {
  const merged: GlossarySense[] = existing.map((sense) => cloneSense(sense));
  const indexMap: number[] = [];
  let changed = false;

  for (const incomingSense of incoming) {
    const matchIndex = merged.findIndex((candidate) => sensesMatch(candidate, incomingSense));
    if (matchIndex >= 0) {
      const updated = mergeLocalizedSense(glossOf(merged[matchIndex]), glossOf(incomingSense));
      const storedWriting = writingOf(merged[matchIndex]);
      const incomingWriting = writingOf(incomingSense);
      let writing = storedWriting ?? incomingWriting;
      let writingChanged = storedWriting == null && incomingWriting != null;
      if (storedWriting && incomingWriting) {
        const union = unionSpellings(storedWriting.spellings, incomingWriting.spellings);
        writing = { spellings: union.spellings };
        writingChanged = union.changed;
      }
      if (updated.changed || writingChanged) {
        merged[matchIndex] = withWriting(updated.value, writing);
        changed = true;
      }
      indexMap.push(matchIndex);
    } else {
      const appendedIndex = merged.length;
      merged.push(cloneSense(incomingSense));
      indexMap.push(appendedIndex);
      changed = true;
    }
  }

  return { senses: merged, indexMap, changed };
}

export function mergeFormOverrides(
  existing: FormOverride[] | undefined,
  incoming: FormOverride[] | undefined,
): { forms: FormOverride[] | undefined; changed: boolean } {
  if (!incoming || incoming.length === 0) {
    return { forms: existing && existing.length > 0 ? existing : undefined, changed: false };
  }
  if (!existing || existing.length === 0) {
    return { forms: incoming.map((item) => ({ ...item })), changed: true };
  }
  const merged = existing.map((item) => ({ ...item }));
  const seen = new Set<FormId>(merged.map((item) => item.id));
  let changed = false;
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push({ ...item });
      changed = true;
    }
  }
  return { forms: merged, changed };
}

export function remapTokensSenseIndex(
  tokens: TextToken[] | undefined,
  refSenseMaps: Map<string, number[]>,
): TextToken[] | undefined {
  if (!tokens || tokens.length === 0 || refSenseMaps.size === 0) return tokens;
  return tokens.map((token) => {
    if (!token.ref) return token;
    const senseMap = refSenseMaps.get(token.ref);
    if (!senseMap) return token;
    if (token.senseIndex == null) return token;
    const prevIndex = token.senseIndex;
    const mappedIndex = senseMap[prevIndex];
    if (mappedIndex === undefined || mappedIndex === prevIndex) return token;
    return { ...token, senseIndex: mappedIndex };
  });
}

const SPELLING_MAX = 40;
const SPELLING_COUNT_MAX = 8;

export function parseSenseSpellings(
  value: unknown,
  reading: string | undefined,
): { ok: true; spellings: string[] } | { ok: false; message: string } {
  const errors: LocalizedIssue[] = [];
  const spellings = normalizeSpellings(
    value,
    "spellings",
    errors,
    vocabIssueFor("", "", reading, "", []),
    reading,
  );
  if (!spellings) {
    return { ok: false, message: errors[0]?.message ?? "spellings lists the kana reading and any kanji this sense accepts" };
  }
  return { ok: true, spellings };
}

export function replaceSenseSpellings(
  senses: readonly GlossarySense[],
  senseIndex: number,
  spellings: readonly string[],
): GlossarySense[] | null {
  if (!Number.isInteger(senseIndex) || senseIndex < 0 || senseIndex >= senses.length) return null;
  return senses.map((sense, index) =>
    index === senseIndex ? withWriting(glossOf(sense), { spellings: [...spellings] }) : cloneSense(sense),
  );
}

export function replaceSenseGloss(
  senses: readonly GlossarySense[],
  senseIndex: number,
  gloss: Partial<Record<Locale, string>>,
): GlossarySense[] | null {
  if (!Number.isInteger(senseIndex) || senseIndex < 0 || senseIndex >= senses.length) return null;
  const current = senses[senseIndex];
  const base = glossOf(current);
  const merged: Partial<Record<Locale, string>> = typeof base === "string" ? {} : { ...base };
  if (typeof base === "string" && base.trim() !== "") merged.en = base;
  for (const [locale, text] of Object.entries(gloss) as [Locale, string][]) {
    if (text.trim() === "") delete merged[locale];
    else merged[locale] = text.trim();
  }
  if (!Object.values(merged).some((text) => typeof text === "string" && text.trim() !== "")) return null;
  const next = withWriting(merged, writingOf(current));
  return senses.map((sense, index) => (index === senseIndex ? next : cloneSense(sense)));
}

export function parseFormOverrides(
  value: unknown,
  pos: PosCode,
): { ok: true; forms: FormOverride[] } | { ok: false; message: string } {
  if (value == null) return { ok: true, forms: [] };
  if (!Array.isArray(value)) return { ok: false, message: "forms must be an array" };
  const allowed = new Set<FormId>(allowedFormIdsForPos(pos));
  const forms: FormOverride[] = [];
  const seen = new Set<FormId>();
  for (const [index, item] of value.entries()) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, message: `forms.${index} must be an object` };
    }
    const row = item as Record<string, unknown>;
    if (!isFormId(row.id) || !allowed.has(row.id)) {
      return { ok: false, message: `forms.${index}.id is not valid for pos "${pos}"` };
    }
    if (seen.has(row.id)) return { ok: false, message: `duplicate form id "${row.id}"` };
    if (typeof row.surface !== "string" || row.surface.trim() === "" || [...row.surface.trim()].length > 80) {
      return { ok: false, message: `forms.${index}.surface must be a non-empty string up to 80 characters` };
    }
    seen.add(row.id);
    forms.push({ id: row.id, surface: row.surface.trim() });
  }
  return { ok: true, forms };
}

export function patchGlossaryVocab(
  glossary: GlossaryMap,
  vocabId: string,
  patch: {
    lemma: string;
    reading: string;
    pos: PosCode;
    homonymId: number;
    key: string;
    senses: readonly GlossarySense[];
    forms?: FormOverride[];
    externalRef?: string;
  },
): { glossary: GlossaryMap; refs: string[] } {
  const refs: string[] = [];
  let changed = false;
  const next: GlossaryMap = {};
  for (const [ref, entry] of Object.entries(glossary)) {
    if (entry.vocabId !== vocabId) {
      next[ref] = entry;
      continue;
    }
    changed = true;
    refs.push(ref);
    const updated: GlossaryEntry = {
      ...entry,
      lemma: patch.lemma,
      pos: patch.pos,
      senses: patch.senses.map((sense) => cloneSense(sense)),
      key: patch.key,
    };
    if (patch.reading !== "") updated.reading = patch.reading;
    else delete updated.reading;
    if (patch.homonymId > 0) updated.homonymId = patch.homonymId;
    else delete updated.homonymId;
    if (patch.forms && patch.forms.length > 0) updated.forms = patch.forms.map((item) => ({ ...item }));
    else delete updated.forms;
    if (patch.externalRef) updated.externalRef = patch.externalRef;
    else delete updated.externalRef;
    next[ref] = updated;
  }
  return { glossary: changed ? next : glossary, refs };
}

export function patchGlossarySpellings(
  glossary: GlossaryMap,
  vocabId: string,
  senseIndex: number,
  spellings: readonly string[],
): { glossary: GlossaryMap; refs: string[] } {
  const refs: string[] = [];
  let changed = false;
  const next: GlossaryMap = {};
  for (const [ref, entry] of Object.entries(glossary)) {
    if (entry.vocabId !== vocabId) {
      next[ref] = entry;
      continue;
    }
    const senses = replaceSenseSpellings(entry.senses, senseIndex, spellings);
    if (!senses) {
      next[ref] = entry;
      continue;
    }
    changed = true;
    refs.push(ref);
    next[ref] = { ...entry, senses };
  }
  return { glossary: changed ? next : glossary, refs };
}

export function senseSpellings(sense: GlossarySense | undefined): string[] {
  if (kanaOnlyField(sense)) return [];
  const spellings = spellingsField(sense);
  return spellings && spellings.length > 0 ? spellings : [];
}

export function glossarySpellingsRequired(senses: readonly GlossarySense[]): boolean {
  return senses.some((sense) => writingOf(sense) == null);
}

function kanaOnlyField(sense: GlossarySense | undefined): boolean {
  return !!sense && typeof sense === "object" && "kanaOnly" in sense && sense.kanaOnly === true;
}

function spellingsField(sense: GlossarySense | undefined): string[] | undefined {
  if (!sense || typeof sense !== "object" || !("spellings" in sense) || !Array.isArray(sense.spellings)) return undefined;
  return sense.spellings.filter((item): item is string => typeof item === "string");
}

function unionSpellings(
  stored: readonly string[],
  incoming: readonly string[],
): { spellings: string[]; changed: boolean } {
  const seen = new Set(stored);
  const spellings = [...stored];
  for (const item of incoming) {
    if (seen.has(item) || spellings.length >= SPELLING_COUNT_MAX) continue;
    seen.add(item);
    spellings.push(item);
  }
  return { spellings, changed: spellings.length !== stored.length };
}

function writingOf(sense: GlossarySense | undefined): { spellings: string[] } | undefined {
  if (kanaOnlyField(sense)) return undefined;
  const spellings = spellingsField(sense);
  if (spellings && spellings.length > 0 && spellings.some((item) => isKanaReading(item))) return { spellings: [...spellings] };
  return undefined;
}

function glossOf(sense: GlossarySense): LocalizedText {
  if (typeof sense === "string") return sense;
  const gloss: Partial<Record<Locale, string>> = {};
  for (const [key, value] of Object.entries(sense)) {
    if (key === "spellings" || typeof value !== "string") continue;
    gloss[key as Locale] = value;
  }
  return gloss;
}

function cloneSense(sense: GlossarySense): GlossarySense {
  return withWriting(glossOf(sense), writingOf(sense));
}

function applySpellings(gloss: LocalizedText, spellings: string[] | undefined): GlossarySense {
  if (!spellings) return gloss;
  if (typeof gloss === "string") return { spellings: [...spellings] };
  return { ...gloss, spellings: [...spellings] };
}

function withWriting(gloss: LocalizedText, writing: { spellings: string[] } | undefined): GlossarySense {
  if (!writing) return gloss;
  return applySpellings(gloss, writing.spellings);
}

function normalizeSenseComparable(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, " ");
}

function sensesMatch(a: GlossarySense, b: GlossarySense): boolean {
  if (typeof a === "string" && typeof b === "string") {
    return normalizeSenseComparable(a) === normalizeSenseComparable(b);
  }
  if (typeof a === "string" && typeof b === "object") {
    const target = normalizeSenseComparable(a);
    return Object.values(b).some((value) => typeof value === "string" && normalizeSenseComparable(value) === target);
  }
  if (typeof a === "object" && typeof b === "string") {
    const target = normalizeSenseComparable(b);
    return Object.values(a).some((value) => typeof value === "string" && normalizeSenseComparable(value) === target);
  }
  const mapA = a as Record<string, string | undefined>;
  const mapB = b as Record<string, string | undefined>;
  for (const [locale, valueA] of Object.entries(mapA)) {
    const valueB = mapB[locale];
    if (
      typeof valueA === "string" &&
      typeof valueB === "string" &&
      valueA.trim() !== "" &&
      normalizeSenseComparable(valueA) === normalizeSenseComparable(valueB)
    ) {
      return true;
    }
  }
  return false;
}

function mergeLocalizedSense(
  base: LocalizedText,
  addition: LocalizedText,
): { value: LocalizedText; changed: boolean } {
  if (typeof addition === "string") {
    return { value: base, changed: false };
  }
  if (typeof base === "string") {
    return { value: { ...addition }, changed: true };
  }
  const merged: Record<string, string> = { ...(base as Record<string, string>) };
  let changed = false;
  for (const [locale, text] of Object.entries(addition as Record<string, string | undefined>)) {
    if (typeof text === "string" && text.trim() !== "" && !merged[locale]) {
      merged[locale] = text;
      changed = true;
    }
  }
  return { value: merged as LocalizedText, changed };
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
  const merged = generated.map((tag) => ({
    id: tag.id,
    surface: overrides.get(tag.id) ?? tag.surface,
  }));
  const seen = new Set(merged.map((tag) => tag.id));
  for (const item of entry.forms) {
    if (!seen.has(item.id)) {
      merged.push({ id: item.id, surface: item.surface });
      seen.add(item.id);
    }
  }
  return merged;
}

export function orderConjugations(tags: ConjugationTag[], activeFormId?: FormId): ConjugationTag[] {
  if (tags.length === 0 || !activeFormId) return tags;
  const index = tags.findIndex((tag) => tag.id === activeFormId);
  if (index <= 0) return tags;
  return [tags[index], ...tags.slice(0, index), ...tags.slice(index + 1)];
}

export function orderSenses(senses: GlossarySense[], senseIndex = 0): RankedSense[] {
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

function vocabIssueFor(
  ref: string,
  lemma: string,
  reading: string | undefined,
  pos: unknown,
  senses: unknown,
) {
  return {
    ref,
    lemma,
    ...(reading ? { reading } : {}),
    pos: typeof pos === "string" ? pos : "",
    senses: describeVocabSenses(senses),
  };
}

function describeVocabSenses(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.map((sense, index) => {
    if (typeof sense === "string") return { index, gloss: sense, spellings: null };
    if (!sense || typeof sense !== "object" || Array.isArray(sense)) return { index, gloss: null, spellings: null };
    const row = sense as Record<string, unknown>;
    const gloss: Partial<Record<Locale, string>> = {};
    for (const [key, item] of Object.entries(row)) {
      if (key === "spellings" || key === "kanaOnly" || typeof item !== "string") continue;
      gloss[key as Locale] = item;
    }
    const spellings = row.kanaOnly === true
      ? null
      : Array.isArray(row.spellings)
        ? row.spellings.filter((item): item is string => typeof item === "string")
        : null;
    return { index, gloss, spellings };
  });
}

function normalizeGlossarySense(
  value: unknown,
  path: string,
  errors: LocalizedIssue[],
  vocab: ReturnType<typeof vocabIssueFor>,
  reading: string | undefined,
): GlossarySense | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    errors.push({ path, message: "sense must be an object with locale glosses and spellings", vocab });
    return null;
  }
  const row = value as Record<string, unknown>;
  if ("kanaOnly" in row) {
    errors.push({
      path,
      message: "spellings lists the kana reading and any kanji this sense accepts",
      vocab,
    });
    return null;
  }
  if (!Object.prototype.hasOwnProperty.call(row, "spellings")) {
    errors.push({
      path: `${path}.spellings`,
      message: "spellings lists the kana reading and any kanji this sense accepts",
      vocab,
    });
    return null;
  }
  const spellings = normalizeSpellings(row.spellings, `${path}.spellings`, errors, vocab, reading);
  if (spellings == null) return null;
  const glossInput: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(row)) {
    if (key === "spellings" || key === "kanaOnly") continue;
    glossInput[key] = item;
  }
  const gloss = normalizeLocalizedText(glossInput, path, errors, { required: true });
  if (gloss == null || typeof gloss === "string") return null;
  return { ...gloss, spellings };
}

function normalizeSpellings(
  value: unknown,
  path: string,
  errors: LocalizedIssue[],
  vocab: ReturnType<typeof vocabIssueFor>,
  reading: string | undefined,
): string[] | null {
  if (!Array.isArray(value)) {
    errors.push({ path, message: "spellings lists the kana reading and any kanji this sense accepts", vocab });
    return null;
  }
  if (value.length === 0) {
    errors.push({
      path,
      message: "spellings lists the kana reading and any kanji this sense accepts",
      vocab,
    });
    return null;
  }
  if (value.length > SPELLING_COUNT_MAX) {
    errors.push({ path, message: `spellings must contain at most ${SPELLING_COUNT_MAX} items` });
    return null;
  }
  const spellings: string[] = [];
  const seen = new Set<string>();
  let failed = false;
  for (const [index, item] of value.entries()) {
    if (typeof item !== "string" || item.trim() === "" || [...item.trim()].length > SPELLING_MAX) {
      errors.push({ path: `${path}.${index}`, message: `spelling must be a non-empty string up to ${SPELLING_MAX} characters` });
      failed = true;
      continue;
    }
    const spelling = item.trim();
    if (seen.has(spelling)) continue;
    seen.add(spelling);
    spellings.push(spelling);
  }
  if (failed) return null;
  const kanaReading = reading && isKanaReading(reading) ? foldKana(reading) : undefined;
  const hasKana = spellings.some((item) => isKanaReading(item) && (kanaReading == null || foldKana(item) === kanaReading));
  if (!hasKana) {
    errors.push({
      path,
      message: "spellings lists the kana reading and any kanji this sense accepts",
      vocab,
    });
    return null;
  }
  return spellings;
}

function foldKana(value: string): string {
  return value.trim().replace(/[\u30a1-\u30f6]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0x60));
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
  const seenLexemes = new Map<string, string>();
  const seenVocabIds = new Map<string, string>();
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

    const senses: GlossarySense[] = [];
    const vocab = vocabIssueFor(id, lemma, reading, row.pos, row.senses);
    if (!Array.isArray(row.senses) || row.senses.length === 0) {
      errors.push({ path: `${entryPath}.senses`, message: "senses must be a non-empty array", vocab });
      entryFailed = true;
    } else {
      for (const [index, sense] of row.senses.entries()) {
        const parsed = normalizeGlossarySense(sense, `${entryPath}.senses.${index}`, errors, vocab, reading);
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

    let vocabId: string | undefined;
    if (row.vocabId != null) {
      if (typeof row.vocabId !== "string" || !VOCAB_UUID.test(row.vocabId.trim())) {
        errors.push({ path: `${entryPath}.vocabId`, message: "vocabId must be a valid uuid" });
        entryFailed = true;
      } else {
        vocabId = row.vocabId.trim().toLowerCase();
      }
    }

    let homonymId: number | undefined;
    if (row.homonymId != null) {
      if (typeof row.homonymId !== "number" || !Number.isInteger(row.homonymId) || row.homonymId < 0 || row.homonymId > 99) {
        errors.push({ path: `${entryPath}.homonymId`, message: "homonymId must be an integer between 0 and 99" });
        entryFailed = true;
      } else if (row.homonymId > 0) {
        homonymId = row.homonymId;
      }
    }

    let externalRef: string | undefined;
    if (row.externalRef != null) {
      if (typeof row.externalRef !== "string" || row.externalRef.trim() === "" || row.externalRef.trim().length > 120) {
        errors.push({ path: `${entryPath}.externalRef`, message: "externalRef must be a non-empty string up to 120 chars" });
        entryFailed = true;
      } else {
        externalRef = row.externalRef.trim();
      }
    }

    if (entryFailed || !isPosCode(row.pos)) {
      failed = true;
      continue;
    }

    const lexemeSignature = `${lemma}\0${reading ?? ""}\0${row.pos}\0${homonymId ?? 0}`;
    const duplicateKey = seenLexemes.get(lexemeSignature);
    if (duplicateKey) {
      errors.push({
        path: entryPath,
        message: `duplicate glossary entry for "${lemma}" (${reading ?? lemma}, ${row.pos}) already defined at "${duplicateKey}"; merge senses into one entry or set homonymId for distinct homonyms`,
      });
      failed = true;
      continue;
    }
    seenLexemes.set(lexemeSignature, id);

    if (vocabId) {
      const duplicateVocabKey = seenVocabIds.get(vocabId);
      if (duplicateVocabKey) {
        errors.push({
          path: `${entryPath}.vocabId`,
          message: `duplicate vocabId "${vocabId}" already referenced by glossary entry "${duplicateVocabKey}"`,
        });
        failed = true;
        continue;
      }
      seenVocabIds.set(vocabId, id);
    }

    result[id] = {
      lemma,
      ...(reading !== undefined ? { reading } : {}),
      pos: row.pos,
      senses,
      ...(forms !== undefined ? { forms } : {}),
      ...(key !== undefined ? { key } : {}),
      ...(vocabId !== undefined ? { vocabId } : {}),
      ...(homonymId !== undefined ? { homonymId } : {}),
      ...(externalRef !== undefined ? { externalRef } : {}),
    };
  }

  if (failed) return null;
  return Object.keys(result).length > 0 ? result : undefined;
}

function isKanaReading(value: string): boolean {
  const trimmed = value.trim();
  return trimmed !== "" && /^[\u3040-\u30ff]+$/u.test(trimmed);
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

    let reading: string | undefined;
    if (row.reading != null) {
      if (typeof row.reading !== "string" || !isKanaReading(row.reading)) {
        errors.push({ path: `${tokenPath}.reading`, message: "reading must be hiragana or katakana" });
        tokenFailed = true;
      } else {
        reading = row.reading.trim();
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

    let formChain: FormId[] | undefined;
    if (row.formChain != null) {
      if (!Array.isArray(row.formChain) || row.formChain.length === 0 || row.formChain.length > 4) {
        errors.push({
          path: `${tokenPath}.formChain`,
          message: "formChain must be an array of 1 to 4 valid formIds",
        });
        tokenFailed = true;
      } else if (!ref) {
        errors.push({ path: `${tokenPath}.formChain`, message: "formChain requires ref" });
        tokenFailed = true;
      } else {
        const parsedChain: FormId[] = [];
        for (const [chainIndex, itemId] of row.formChain.entries()) {
          if (!isFormId(itemId)) {
            errors.push({
              path: `${tokenPath}.formChain.${chainIndex}`,
              message: "invalid formId in formChain",
            });
            tokenFailed = true;
          } else {
            parsedChain.push(itemId);
          }
        }
        if (parsedChain.length > 0) formChain = parsedChain;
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
      ...(reading !== undefined ? { reading } : {}),
      ...(clickable !== undefined ? { clickable } : {}),
      ...(formId !== undefined ? { formId } : {}),
      ...(formChain !== undefined ? { formChain } : {}),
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
    const vocab = {
      ref: token.ref,
      lemma: entry.lemma,
      ...(entry.reading ? { reading: entry.reading } : {}),
      pos: entry.pos,
      senses: entry.senses.map((sense, index) => ({
        index,
        gloss: glossOf(sense),
        spellings: kanaOnlyField(sense) ? null : (spellingsField(sense) ?? null),
      })),
    };
    if (token.senseIndex == null) {
      errors.push({
        path: `${tokenPath}.senseIndex`,
        message: "senseIndex is required when ref is set",
        vocab,
      });
    } else if (token.senseIndex >= entry.senses.length) {
      errors.push({
        path: `${tokenPath}.senseIndex`,
        message: `senseIndex must be less than glossary.${token.ref}.senses length (${entry.senses.length})`,
        vocab,
      });
    }
    if (token.formId != null || (token.formChain && token.formChain.length > 0)) {
      const available = new Set<FormId>(allowedFormIdsForPos(entry.pos));
      for (const override of entry.forms ?? []) available.add(override.id);
      if (token.formId != null && !available.has(token.formId)) {
        errors.push({
          path: `${tokenPath}.formId`,
          message: `formId "${token.formId}" is not valid for pos "${entry.pos}"`,
        });
      }
      if (token.formChain) {
        for (const [chainIndex, stepId] of token.formChain.entries()) {
          if (!available.has(stepId)) {
            errors.push({
              path: `${tokenPath}.formChain.${chainIndex}`,
              message: `formId "${stepId}" is not valid for pos "${entry.pos}"`,
            });
          }
        }
      }
    }
  }
}

const SPECIAL_POLITE_V5R = new Set([
  "いらっしゃる",
  "おっしゃる",
  "仰る",
  "くださる",
  "下さる",
  "なさる",
  "為さる",
  "ござる",
]);

const U_ONBIN_V5U = new Set(["問う", "とう", "乞う", "こう", "請う"]);

const COMPOUND_II_ADJECTIVES = new Set([
  "いい",
  "かっこいい",
  "格好いい",
  "カッコいい",
  "心地いい",
  "ここちいい",
  "居心地いい",
  "住み心地いい",
  "気持ちいい",
  "きもちいい",
  "調子いい",
  "頭いい",
  "仲いい",
  "運いい",
]);

function isYoiConjugatingIAdj(lemma: string): boolean {
  return COMPOUND_II_ADJECTIVES.has(lemma) || lemma.endsWith("がいい");
}

function generateJapaneseConjugations(entry: GlossaryEntry): ConjugationTag[] {
  const { lemma, pos } = entry;

  if (pos === "v1" && lemma.endsWith("る")) {
    const stem = lemma.slice(0, -1);
    const isDekiru = lemma === "できる" || lemma === "出来る";
    const tags: ConjugationTag[] = [
      { id: "dict", surface: lemma },
      { id: "masu", surface: `${stem}ます` },
      { id: "te", surface: `${stem}て` },
      { id: "ta", surface: `${stem}た` },
      { id: "nai", surface: `${stem}ない` },
    ];
    if (!isDekiru) {
      tags.push(
        { id: "potential", surface: `${stem}られる` },
        { id: "passive", surface: `${stem}られる` },
        { id: "causative", surface: `${stem}させる` },
        { id: "causative_passive", surface: `${stem}させられる` },
        { id: "imperative", surface: `${stem}ろ` },
      );
    }
    tags.push(
      { id: "ba", surface: `${stem}れば` },
      { id: "volitional", surface: `${stem}よう` },
    );
    return tags;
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
        { id: "passive", surface: `${prefix}来られる` },
        { id: "causative", surface: `${prefix}来させる` },
        { id: "causative_passive", surface: `${prefix}来させられる` },
        { id: "imperative", surface: `${prefix}来い` },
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
        { id: "passive", surface: `${prefix}こられる` },
        { id: "causative", surface: `${prefix}こさせる` },
        { id: "causative_passive", surface: `${prefix}こさせられる` },
        { id: "imperative", surface: `${prefix}こい` },
        { id: "ba", surface: `${prefix}くれば` },
        { id: "volitional", surface: `${prefix}こよう` },
      ];
    }
    return [];
  }

  if (pos === "vs") {
    const prefix = lemma.endsWith("する") ? lemma.slice(0, -2) : lemma;
    return [
      { id: "dict", surface: `${prefix}する` },
      { id: "masu", surface: `${prefix}します` },
      { id: "te", surface: `${prefix}して` },
      { id: "ta", surface: `${prefix}した` },
      { id: "nai", surface: `${prefix}しない` },
      { id: "potential", surface: `${prefix}できる` },
      { id: "passive", surface: `${prefix}される` },
      { id: "causative", surface: `${prefix}させる` },
      { id: "causative_passive", surface: `${prefix}させられる` },
      { id: "imperative", surface: `${prefix}しろ` },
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
    const isAru = pos === "v5r" && (lemma === "ある" || lemma === "有る");
    const isWakaru = pos === "v5r" && (lemma === "わかる" || lemma === "分かる" || lemma === "解る" || lemma === "判る");
    const isSpecialPolite = pos === "v5r" && SPECIAL_POLITE_V5R.has(lemma);
    const isUOnbin = pos === "v5u" && U_ONBIN_V5U.has(lemma);

    const masuSurface = isSpecialPolite ? `${stem}います` : `${stem}${godan.i}ます`;
    const teSurface = isUOnbin ? `${stem}うて` : `${stem}${godan.te}`;
    const taSurface = isUOnbin ? `${stem}うた` : `${stem}${godan.ta}`;
    const naiSurface = isAru ? "ない" : `${stem}${godan.a}ない`;

    const tags: ConjugationTag[] = [
      { id: "dict", surface: lemma },
      { id: "masu", surface: masuSurface },
      { id: "te", surface: teSurface },
      { id: "ta", surface: taSurface },
      { id: "nai", surface: naiSurface },
    ];

    if (!isAru && !isWakaru && !isSpecialPolite) {
      tags.push({ id: "potential", surface: `${stem}${godan.e}る` });
    }
    if (!isAru && !isWakaru && !isSpecialPolite) {
      tags.push({ id: "passive", surface: `${stem}${godan.a}れる` });
    }
    if (!isAru && !isSpecialPolite) {
      tags.push(
        { id: "causative", surface: `${stem}${godan.a}せる` },
        { id: "causative_passive", surface: `${stem}${godan.a}せられる` },
      );
    }
    if (!isAru && !isWakaru && lemma !== "ござる") {
      tags.push({ id: "imperative", surface: isSpecialPolite ? `${stem}い` : `${stem}${godan.e}` });
    }

    tags.push(
      { id: "ba", surface: `${stem}${godan.e}ば` },
      { id: "volitional", surface: `${stem}${godan.o}う` },
    );
    return tags;
  }

  if (pos === "adj-i" && lemma.endsWith("い")) {
    const stem = isYoiConjugatingIAdj(lemma) ? `${lemma.slice(0, -2)}よ` : lemma.slice(0, -1);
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

const ICHIDAN_RESULT_FORMS = new Set<FormId>(["passive", "potential", "causative", "causative_passive"]);

function orthographicCore(text: string): string {
  return text.replace(/^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu, "");
}

function isKanaWord(text: string): boolean {
  return text !== "" && /^[\u3040-\u30ff]+$/u.test(text);
}

function formSurface(surface: string, pos: PosCode, formId: FormId): string | null {
  const tags = buildConjugations({ lemma: surface, pos, senses: ["."] });
  const found = tags.find((tag) => tag.id === formId);
  if (found) return found.surface;
  return formId === "dict" ? surface : null;
}

function applyFormChain(surface: string, pos: PosCode, chain: readonly FormId[]): string | null {
  let current = surface;
  let currentPos = pos;
  for (const formId of chain) {
    const next = formSurface(current, currentPos, formId);
    if (!next) return null;
    current = next;
    if (ICHIDAN_RESULT_FORMS.has(formId) && current.endsWith("る")) currentPos = "v1";
  }
  return current;
}

export function dictationSurfacesForToken(
  token: Pick<TextToken, "text" | "reading" | "formId" | "formChain" | "senseIndex">,
  entry: Pick<GlossaryEntry, "lemma" | "reading" | "pos" | "senses"> | undefined,
): string[] {
  const text = orthographicCore(token.text);
  const forms: string[] = [];
  if (text) forms.push(text);
  const reading = token.reading?.trim();
  if (reading) forms.push(reading);
  else {
    const derived = sentenceReadingForToken(token, entry);
    if (derived) forms.push(derived);
  }
  if (
    entry &&
    token.senseIndex != null &&
    token.senseIndex >= 0 &&
    token.senseIndex < entry.senses.length
  ) {
    const chain = token.formChain && token.formChain.length > 0 ? token.formChain : [token.formId ?? "dict"];
    for (const spelling of senseSpellings(entry.senses[token.senseIndex])) {
      const surface = applyFormChain(spelling, entry.pos, chain);
      if (surface) forms.push(orthographicCore(surface));
    }
  }
  return [...new Set(forms.filter((form) => form !== ""))];
}

/** Kana pronunciation of this token in the sentence, derived from the glossary reading and the token's form. */
export function sentenceReadingForToken(
  token: Pick<TextToken, "text" | "formId" | "formChain">,
  entry: Pick<GlossaryEntry, "lemma" | "reading" | "pos"> | undefined,
): string | undefined {
  const text = orthographicCore(token.text);
  if (!text || !/[\u4e00-\u9faf]/u.test(text) || !entry) return undefined;
  const lemma = entry.lemma.trim();
  const dictReading = (entry.reading ?? "").trim();
  if (lemma === "" || !isKanaWord(dictReading)) return undefined;
  const chain = token.formChain && token.formChain.length > 0 ? token.formChain : [token.formId ?? "dict"];
  const lemmaSurface = applyFormChain(lemma, entry.pos, chain);
  const readingSurface = applyFormChain(dictReading, entry.pos, chain);
  if (!lemmaSurface || !readingSurface) return undefined;
  if (orthographicCore(lemmaSurface) !== text || !isKanaWord(readingSurface) || readingSurface === text) {
    return undefined;
  }
  return readingSurface;
}
