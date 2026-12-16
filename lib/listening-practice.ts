import type { ListeningSegment } from "./listening-segments";
import { resolveLocalizedTerms, resolveLocalizedText, type Locale } from "./i18n";
import { orderSenses, type GlossaryMap, type PosCode, type TextToken } from "./word-lookup";

export type WordTile = { id: string; text: string };

export type TileLayoutPart =
  | { kind: "tile"; slotIndex: number }
  | { kind: "punct"; text: string };

export type TileExercise = {
  tiles: WordTile[];
  answer: string[];
  layout: TileLayoutPart[];
  punctuationSuffix: string;
};

export type KeywordClozeExercise = {
  prefix: string;
  suffix: string;
  target: string;
  tip: string;
  choices: string[];
  source: "curated" | "terms" | "glossary" | "auto";
};

export type DictationCheckResult = {
  ok: boolean;
  normalizedInput: string;
  normalizedExpected: string;
  matchedWords: Array<{ text: string; matched: boolean }>;
};

export type DictationBlock = { id: string; expected: string; kanaExpected?: string };

export type DictationBlockResult = { id: string; input: string; matched: boolean };

export type DictationBlocksCheckResult = { ok: boolean; blocks: DictationBlockResult[] };

const TILE_MAX = 9;
const TERMINAL_PUNCT = /[.?!。？！]+$/u;
const JP_FUNCTION = new Set([
  "は", "が", "を", "に", "へ", "と", "で", "も", "の", "や", "ね", "よ", "か", "な", "わ", "さ", "ぞ", "ぜ",
  "ば", "て", "し", "た", "だ", "じゃ", "ちゃ",
  "から", "まで", "って", "ので", "けど", "ても", "では", "には", "とは", "より", "だけ", "など",
  "です", "ます", "ました", "ません", "でしょう",
]);
const EN_FUNCTION = new Set(["a", "an", "the", "to", "of", "in", "on", "at", "for", "and", "or", "but", "as", "by", "if"]);
const SKIP_POS = new Set<PosCode>(["particle", "conjunction", "interjection"]);
const FILLERS = new Set([
  "はい", "ええ", "うん", "ああ", "おお",
  "ありがとう", "ありがとうございます", "どうも", "どうもありがとうございます",
  "わかりました", "分かりました", "わかった", "了解",
  "ok", "okay", "yes", "yeah", "yep", "hi", "hello", "hey", "bye", "thanks", "thankyou",
  "ごめん", "ごめんなさい", "すみません", "すいません",
]);

type Atom = { text: string; kind: "word" | "space" | "punct" };

type WordSegmenter = {
  segment(input: string): Iterable<{ segment: string }>;
};

export function buildWordTileExercise(
  segment: Pick<ListeningSegment, "line" | "tokens">,
  language?: string,
  seed?: string,
): TileExercise {
  const line = segment.line ?? "";
  const model = buildPracticeChunks(segment, language);
  const answer = model.chunks.map((chunk) => chunk.text);
  const tiles = answer.map((text, index) => ({ id: `t${index}`, text }));
  const shuffleSeed = seed && seed.trim() !== "" ? seed : line;
  return {
    tiles: shuffleTiles(tiles, `${shuffleSeed}:tiles`),
    answer,
    layout: model.layout,
    punctuationSuffix: model.punctuationSuffix,
  };
}

export function buildDictationBlocks(
  segment: Pick<ListeningSegment, "line" | "tokens">,
  glossary?: GlossaryMap,
  language?: string,
): DictationBlock[] {
  const { pieces } = collectWordPieces(rejoinInternalConnectors(dictationLexAtoms(segment, language, glossary)));
  return pieces
    .filter((piece) => piece.text !== "")
    .map((piece, index) => {
      const block: DictationBlock = { id: `b${index}`, expected: piece.text };
      if (piece.reading) block.kanaExpected = piece.reading;
      return block;
    });
}

export function buildKeywordClozeExercise(args: {
  segment: ListeningSegment;
  allSegments: ListeningSegment[];
  glossary?: GlossaryMap;
  locale: Locale;
  translationLocale: Locale;
  language?: string;
  seed?: string;
}): KeywordClozeExercise | null {
  const seed = args.seed && args.seed.trim() !== "" ? args.seed : args.segment.line;
  const curated = curatedCloze(args, seed);
  if (curated) return curated;
  const fromTerms = termsCloze(args, seed);
  if (fromTerms) return fromTerms;
  const fromGlossary = glossaryCloze(args, seed);
  if (fromGlossary) return fromGlossary;
  return autoCloze(args, seed);
}

export function checkDictation(
  input: string,
  segment: Pick<ListeningSegment, "line" | "tokens">,
  glossary?: GlossaryMap,
  language?: string,
): DictationCheckResult {
  const line = segment.line ?? "";
  const normalizedInput = normalizeLoose(input);
  const normalizedExpected = normalizeLoose(line);
  const inputCompact = normalizedInput.replace(/ /g, "");
  const expectedCompact = normalizedExpected.replace(/ /g, "");
  const lineHasSpaces = /\s/u.test(line.normalize("NFKC"));
  const expanded = kanaExpandedLine(line, segment.tokens, glossary);
  const expandedCompact = expanded == null ? null : normalizeLoose(expanded).replace(/ /g, "");
  const directOk = lineHasSpaces ? normalizedInput === normalizedExpected : inputCompact === expectedCompact;
  const kanaOk = expandedCompact != null && expandedCompact !== expectedCompact && inputCompact === expandedCompact;
  const ok = directOk || kanaOk || (expandedCompact != null && inputCompact === expandedCompact && inputCompact === expectedCompact);
  const chunks = dictationChunks(segment, glossary, language);
  if (ok) {
    return {
      ok: true,
      normalizedInput,
      normalizedExpected,
      matchedWords: chunks.map((chunk) => ({ text: chunk.text, matched: true })),
    };
  }
  const matchedWords = lineHasSpaces
    ? alignSpaced(chunks, normalizedInput)
    : alignCompact(chunks, inputCompact);
  return { ok: false, normalizedInput, normalizedExpected, matchedWords };
}

export function isDictationBlockMatch(input: string, block: DictationBlock): boolean {
  const normalized = normalizeBlockText(input);
  const expected = normalizeBlockText(block.expected);
  const kana = block.kanaExpected ? normalizeBlockText(block.kanaExpected) : "";
  return normalized !== "" && (normalized === expected || (kana !== "" && normalized === kana));
}

export function checkDictationBlocks(
  inputs: readonly string[],
  blocks: readonly DictationBlock[],
): DictationBlocksCheckResult {
  const results = blocks.map((block, index) => {
    const input = inputs[index] ?? "";
    return { id: block.id, input, matched: isDictationBlockMatch(input, block) };
  });
  return { ok: blocks.length > 0 && results.every((result) => result.matched), blocks: results };
}

export function pickChallengeSentenceIndex(
  segments: ListeningSegment[],
  hardSentences: readonly number[],
  seed?: string,
): number {
  if (segments.length === 0) return 0;
  const hard = [...new Set(hardSentences.filter((index) => Number.isInteger(index) && index >= 0 && index < segments.length))];
  if (hard.length > 0) return hard[hashString(seed ?? "hard") % hard.length];
  const scores = segments.map(scoreSegment);
  const best = Math.max(...scores);
  const candidates = scores.flatMap((score, index) => (score === best ? [index] : []));
  const pickSeed = seed ?? segments.map((segment) => segment.line).join("\n");
  return candidates[hashString(pickSeed || "challenge") % candidates.length] ?? 0;
}

function curatedCloze(
  args: {
    segment: ListeningSegment;
    allSegments: ListeningSegment[];
    locale: Locale;
    translationLocale: Locale;
    language?: string;
  },
  seed: string,
): KeywordClozeExercise | null {
  const challenge = args.segment.challenge;
  if (!challenge?.target || !args.segment.line.includes(challenge.target)) return null;
  const tip =
    resolveLocalizedText(challenge.tip, args.locale) ||
    resolveLocalizedText(challenge.tip, args.translationLocale) ||
    lengthTip(challenge.target, args.locale);
  const provided = challenge.choices?.filter((choice) => choice.trim() !== "");
  const choices =
    provided && provided.length >= 2 && provided.includes(challenge.target)
      ? shuffle(provided, `${seed}:choices`)
      : fillChoices(challenge.target, distractorsFor(challenge.target, args.segment, args.allSegments, args.language), seed);
  const blank = splitBlank(args.segment.line, challenge.target);
  if (!blank) return null;
  return { ...blank, target: challenge.target, tip, choices, source: "curated" };
}

function termsCloze(
  args: { segment: ListeningSegment; allSegments: ListeningSegment[]; locale: Locale; translationLocale: Locale; language?: string },
  seed: string,
): KeywordClozeExercise | null {
  const lists = [resolveLocalizedTerms(args.segment.terms, args.translationLocale), resolveLocalizedTerms(args.segment.terms, args.locale)];
  const terms = lists.find((list) => list.length > 0) ?? [];
  const matches = terms.flatMap((term) => {
    const parts = splitTerm(term);
    if (!parts || !args.segment.line.includes(parts.head)) return [];
    return [parts];
  });
  if (matches.length === 0) return null;
  matches.sort((a, b) => [...b.head].length - [...a.head].length || (a.head < b.head ? -1 : 1));
  const bestLength = [...matches[0].head].length;
  const top = matches.filter((match) => [...match.head].length === bestLength);
  const picked = top[hashString(`${seed}:term`) % top.length];
  const blank = splitBlank(args.segment.line, picked.head);
  if (!blank) return null;
  const tip = picked.tip || lengthTip(picked.head, args.locale);
  return {
    ...blank,
    target: picked.head,
    tip,
    choices: fillChoices(picked.head, distractorsFor(picked.head, args.segment, args.allSegments, args.language), seed),
    source: "terms",
  };
}

function glossaryCloze(
  args: {
    segment: ListeningSegment;
    allSegments: ListeningSegment[];
    glossary?: GlossaryMap;
    locale: Locale;
    translationLocale: Locale;
    language?: string;
  },
  seed: string,
): KeywordClozeExercise | null {
  if (!args.glossary || !args.segment.tokens) return null;
  const candidates = args.segment.tokens.flatMap((token) => {
    if (!token.ref) return [];
    const entry = args.glossary?.[token.ref];
    if (!entry || SKIP_POS.has(entry.pos)) return [];
    const surface = coreText(token.text);
    if (!surface || !args.segment.line.includes(surface)) return [];
    const senseIndex = token.senseIndex ?? 0;
    const active = orderSenses(entry.senses, senseIndex).find((sense) => sense.isActive);
    const tip =
      resolveLocalizedText(active?.sense, args.translationLocale) ||
      resolveLocalizedText(active?.sense, args.locale);
    if (!tip) return [];
    return [{ surface, tip }];
  });
  if (candidates.length === 0) return null;
  const bestLength = Math.max(...candidates.map((candidate) => [...candidate.surface].length));
  const top = candidates.filter((candidate) => [...candidate.surface].length === bestLength);
  const picked = top[hashString(`${seed}:glossary`) % top.length];
  const blank = splitBlank(args.segment.line, picked.surface);
  if (!blank) return null;
  return {
    ...blank,
    target: picked.surface,
    tip: picked.tip,
    choices: fillChoices(picked.surface, distractorsFor(picked.surface, args.segment, args.allSegments, args.language), seed),
    source: "glossary",
  };
}

function autoCloze(
  args: { segment: ListeningSegment; allSegments: ListeningSegment[]; locale: Locale; translationLocale: Locale; language?: string },
  seed: string,
): KeywordClozeExercise | null {
  const words = contentWords(args.segment, args.language).filter((word) => [...word].length >= 2);
  const pool = words.length > 0 ? words : contentWords(args.segment, args.language);
  if (pool.length === 0) return null;
  const bestLength = Math.max(...pool.map((word) => [...word].length));
  const top = pool.filter((word) => [...word].length === bestLength);
  const target = top[hashString(`${seed}:auto`) % top.length];
  const blank = splitBlank(args.segment.line, target);
  if (!blank) return null;
  const snippet = translationSnippet(args.segment, args.translationLocale, target);
  const hint = lengthTip(target, args.locale);
  return {
    ...blank,
    target,
    tip: snippet ? `${hint} — ${snippet}` : hint,
    choices: fillChoices(target, distractorsFor(target, args.segment, args.allSegments, args.language), seed),
    source: "auto",
  };
}

function splitTerm(term: string): { head: string; tip: string } | null {
  const index = term.search(/[:：(\uFF08\u2014-]/u);
  if (index <= 0) return null;
  const head = term.slice(0, index).trim();
  if (!head) return null;
  const tip = term
    .slice(index + 1)
    .trim()
    .replace(/^[\uFF09)]\s*/u, "")
    .replace(/[\uFF09)]\s*$/u, "")
    .trim();
  return { head, tip };
}

function splitBlank(line: string, target: string): { prefix: string; suffix: string } | null {
  const index = line.indexOf(target);
  if (index < 0) return null;
  return { prefix: line.slice(0, index), suffix: line.slice(index + target.length) };
}

function distractorsFor(
  target: string,
  segment: ListeningSegment,
  allSegments: ListeningSegment[],
  language: string | undefined,
): string[] {
  const targetLength = [...target].length;
  const script = scriptOf(target);
  const words: string[] = [];
  for (const other of allSegments) {
    if (other === segment) continue;
    for (const word of contentWords(other, language)) {
      if (word === target || scriptOf(word) !== script) continue;
      words.push(word);
    }
  }
  return [...new Set(words)]
    .sort((a, b) => Math.abs([...a].length - targetLength) - Math.abs([...b].length - targetLength) || (a < b ? -1 : 1))
    .slice(0, 8);
}

function fillChoices(target: string, distractors: string[], seed: string): string[] {
  const choices: string[] = [];
  const seen = new Set<string>();
  const add = (value: string) => {
    const text = value.trim();
    if (!text || seen.has(text)) return;
    seen.add(text);
    choices.push(text);
  };
  add(target);
  for (const distractor of distractors) add(distractor);
  let variant = 0;
  while (choices.length < 4 && variant < 8) {
    add(harmlessVariant(target, variant));
    variant += 1;
  }
  const limited = choices.slice(0, 4);
  if (!limited.includes(target)) limited[0] = target;
  return shuffle(limited, `${seed}:choices`);
}

function harmlessVariant(target: string, index: number): string {
  const cjk = /[\u3040-\u30ff\u4e00-\u9faf]/u.test(target);
  const suffixes = cjk ? ["ね", "よ", "わ", "ぞ"] : ["s", "ed", "ing", "er"];
  return `${target}${suffixes[index % suffixes.length]}`;
}

function wordCores(segment: Pick<ListeningSegment, "line" | "tokens">, language: string | undefined): string[] {
  const atoms = segment.tokens && segment.tokens.length > 0 ? atomsFromTokens(segment.tokens) : atomsFromLine(segment.line, language);
  return foldAtoms(atoms).pieces.flatMap((piece) => {
    const core = coreText(piece);
    if (!core || isPunctuationText(core)) return [];
    return [core];
  });
}

function contentWords(segment: Pick<ListeningSegment, "line" | "tokens">, language: string | undefined): string[] {
  return wordCores(segment, language).filter((word) => !isFunctionWord(word));
}

function lengthTip(target: string, locale: Locale): string {
  const count = [...target].length;
  const hint = lengthLabel(target, count, locale);
  const mask = maskedHint(target);
  return mask ? `${hint} · ${mask}` : hint;
}

function lengthLabel(target: string, count: number, locale: Locale): string {
  const cjk = /[\u3040-\u30ff\u4e00-\u9faf]/u.test(target);
  if (locale === "zh-CN") return `${count} 个字`;
  if (locale === "ja") return `${count}文字`;
  if (cjk) return `${count} ${count === 1 ? "character" : "characters"}`;
  return `${count} ${count === 1 ? "letter" : "letters"}`;
}

function maskedHint(target: string): string {
  const chars = [...target];
  if (chars.length <= 1) return "";
  if (chars.length === 2) return `${chars[0]}_`;
  return `${chars[0]}${"_".repeat(chars.length - 2)}${chars[chars.length - 1]}`;
}

function translationSnippet(segment: ListeningSegment, locale: Locale, target: string): string {
  const text = resolveLocalizedText(segment.translation, locale).trim();
  if (!text || text.includes(target)) return "";
  const clause = text.split(/[。．.！!？?\n]/u)[0] ?? text;
  return [...clause].slice(0, 24).join("");
}

function atomsFromTokens(tokens: Pick<TextToken, "text">[]): Atom[] {
  const atoms: Atom[] = [];
  for (const token of tokens) {
    if (!token.text) continue;
    const match = token.text.match(/^(.*?)([.?!。？！]+)$/u);
    if (match?.[1] && match[2] && !isPunctuationText(token.text)) {
      atoms.push(atomFromText(match[1]));
      atoms.push({ text: match[2], kind: "punct" });
      continue;
    }
    atoms.push(atomFromText(token.text));
  }
  return atoms;
}

function atomsFromLine(line: string, language: string | undefined): Atom[] {
  const segmenter = createSegmenter(language);
  if (!segmenter) return atomsFromRegex(line);
  const atoms: Atom[] = [];
  for (const part of segmenter.segment(line)) {
    if (part.segment !== "") atoms.push(atomFromText(part.segment));
  }
  return atoms.length > 0 ? atoms : atomsFromRegex(line);
}

function atomsFromRegex(line: string): Atom[] {
  return (line.match(/[A-Za-z0-9]+(?:['’][A-Za-z0-9]+)?|\s+|[^\s]/gu) ?? []).map(atomFromText);
}

function createSegmenter(language: string | undefined): WordSegmenter | null {
  const intl = Intl as typeof Intl & {
    Segmenter?: new (locale?: string, options?: { granularity: "word" }) => WordSegmenter;
  };
  if (typeof intl.Segmenter !== "function") return null;
  const locale = language?.trim() || undefined;
  try {
    return new intl.Segmenter(locale, { granularity: "word" });
  } catch {
    try {
      return new intl.Segmenter(undefined, { granularity: "word" });
    } catch {
      return null;
    }
  }
}

function atomFromText(text: string): Atom {
  if (/^\s+$/u.test(text)) return { text, kind: "space" };
  if (isPunctuationText(text)) return { text, kind: "punct" };
  return { text, kind: "word" };
}

function isPunctuationText(text: string): boolean {
  return /^[\p{P}\p{S}]+$/u.test(text);
}

type LexAtom = {
  kind: "word" | "space" | "punct";
  text: string;
  reading?: string;
};

type WordPiece = {
  text: string;
  reading?: string;
  punctBefore: string;
  spacedBefore: boolean;
};

function buildPracticeChunks(
  segment: Pick<ListeningSegment, "line" | "tokens">,
  language: string | undefined,
  glossary?: GlossaryMap,
): { chunks: WordPiece[]; layout: TileLayoutPart[]; punctuationSuffix: string } {
  const line = segment.line ?? "";
  const atoms =
    segment.tokens && segment.tokens.length > 0
      ? lexAtomsFromTokens(segment.tokens, glossary)
      : lexAtomsFromLine(line, language);
  const { pieces, trailing } = collectWordPieces(rejoinInternalConnectors(atoms));
  const chunks = chunkWordPieces(pieces);
  const layout: TileLayoutPart[] = [];
  chunks.forEach((chunk, slotIndex) => {
    if (chunk.punctBefore) layout.push({ kind: "punct", text: chunk.punctBefore });
    layout.push({ kind: "tile", slotIndex });
  });
  if (trailing) layout.push({ kind: "punct", text: trailing });
  return { chunks, layout, punctuationSuffix: trailing };
}

function lexAtomsFromTokens(tokens: Pick<TextToken, "text" | "ref">[], glossary?: GlossaryMap): LexAtom[] {
  const atoms: LexAtom[] = [];
  for (const token of tokens) {
    if (!token.text) continue;
    const parts = splitLexical(token.text);
    const words = parts.filter((part) => part.kind === "word");
    const rawReading = token.ref ? glossary?.[token.ref]?.reading : undefined;
    const reading = words.length === 1 && rawReading ? coreText(rawReading) : "";
    for (const part of parts) {
      if (part.kind === "word" && reading) atoms.push({ kind: "word", text: part.text, reading });
      else atoms.push({ kind: part.kind, text: part.text });
    }
  }
  return atoms;
}

function lexAtomsFromLine(line: string, language: string | undefined): LexAtom[] {
  const segmenter = createSegmenter(language);
  if (!segmenter) return splitLexical(line);
  const atoms: LexAtom[] = [];
  for (const part of segmenter.segment(line)) {
    if (part.segment !== "") atoms.push(...splitLexical(part.segment));
  }
  return atoms.length > 0 ? atoms : splitLexical(line);
}

function dictationLexAtoms(
  segment: Pick<ListeningSegment, "line" | "tokens">,
  language: string | undefined,
  glossary?: GlossaryMap,
): LexAtom[] {
  if (segment.tokens && segment.tokens.length > 0) {
    const atoms: LexAtom[] = [];
    for (const token of segment.tokens) {
      if (!token.text) continue;
      if (token.ref) atoms.push(...lexAtomsFromTokens([token], glossary));
      else atoms.push(...lexAtomsFromLine(token.text, language));
    }
    return atoms;
  }
  return lexAtomsFromLine(segment.line ?? "", language);
}

function splitLexical(text: string): LexAtom[] {
  const chars = Array.from(text);
  const atoms: LexAtom[] = [];
  let word = "";
  let punct = "";
  let space = "";
  const flushWord = () => {
    if (!word) return;
    atoms.push({ kind: "word", text: word });
    word = "";
  };
  const flushPunct = () => {
    if (!punct) return;
    atoms.push({ kind: "punct", text: punct });
    punct = "";
  };
  const flushSpace = () => {
    if (!space) return;
    atoms.push({ kind: "space", text: space });
    space = "";
  };
  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index];
    if (isInternalConnector(chars, index)) {
      flushPunct();
      flushSpace();
      word += char;
      continue;
    }
    if (isSpaceChar(char)) {
      flushWord();
      flushPunct();
      space += char;
      continue;
    }
    if (isPunctChar(char)) {
      flushWord();
      flushSpace();
      punct += char;
      continue;
    }
    flushPunct();
    flushSpace();
    word += char;
  }
  flushWord();
  flushPunct();
  flushSpace();
  return atoms;
}

function isInternalConnector(chars: string[], index: number): boolean {
  const char = chars[index];
  if (char !== "'" && char !== "’" && char !== "-") return false;
  const prev = chars[index - 1];
  const next = chars[index + 1];
  return Boolean(prev && next && isLetter(prev) && isLetter(next));
}

function isLetter(char: string): boolean {
  return /\p{L}/u.test(char);
}

function isSpaceChar(char: string): boolean {
  return /^\s$/u.test(char);
}

function isPunctChar(char: string): boolean {
  return /[\p{P}\p{S}]/u.test(char);
}

function rejoinInternalConnectors(atoms: LexAtom[]): LexAtom[] {
  const joined: LexAtom[] = [];
  for (let index = 0; index < atoms.length; index += 1) {
    const atom = atoms[index];
    const prev = joined[joined.length - 1];
    const next = atoms[index + 1];
    if (
      prev &&
      prev.kind === "word" &&
      atom.kind === "punct" &&
      (atom.text === "-" || atom.text === "'" || atom.text === "’") &&
      next &&
      next.kind === "word" &&
      /\p{L}$/u.test(prev.text) &&
      /^\p{L}/u.test(next.text)
    ) {
      const reading =
        prev.reading || next.reading
          ? `${prev.reading ?? prev.text}${atom.text}${next.reading ?? next.text}`
          : undefined;
      prev.text += atom.text + next.text;
      if (reading) prev.reading = reading;
      index += 1;
      continue;
    }
    joined.push({ kind: atom.kind, text: atom.text, ...(atom.reading ? { reading: atom.reading } : {}) });
  }
  return joined;
}

function collectWordPieces(atoms: LexAtom[]): { pieces: WordPiece[]; trailing: string } {
  const pieces: WordPiece[] = [];
  let pendingPunct = "";
  let sawSpace = false;
  for (const atom of atoms) {
    if (atom.kind === "space") {
      sawSpace = true;
      continue;
    }
    if (atom.kind === "punct") {
      pendingPunct += atom.text;
      continue;
    }
    pieces.push({
      text: atom.text,
      ...(atom.reading ? { reading: atom.reading } : {}),
      punctBefore: pendingPunct,
      spacedBefore: pieces.length > 0 && sawSpace,
    });
    pendingPunct = "";
    sawSpace = false;
  }
  return { pieces, trailing: pendingPunct };
}

function chunkWordPieces(pieces: WordPiece[]): WordPiece[] {
  if (pieces.length === 0) return [];
  const originalCount = pieces.length;
  const runs = splitWordRuns(pieces);
  let chunked = runs.map((run) => mergeFunctionPieces(run));
  let flat = chunked.flat();
  if (flat.length < 2 && originalCount > 1) {
    chunked = runs;
    flat = chunked.flat();
  }
  if (flat.length > TILE_MAX) {
    chunked = shrinkWordRuns(chunked, TILE_MAX);
    flat = chunked.flat();
  }
  if (flat.length === 1 && originalCount > 1) {
    chunked = shrinkWordRuns(runs, Math.min(originalCount, TILE_MAX));
    flat = chunked.flat();
  }
  return flat.filter((piece) => piece.text !== "");
}

function splitWordRuns(pieces: WordPiece[]): WordPiece[][] {
  const runs: WordPiece[][] = [];
  let current: WordPiece[] = [];
  for (const piece of pieces) {
    if (current.length > 0 && piece.punctBefore) {
      runs.push(current);
      current = [];
    }
    current.push(piece);
  }
  if (current.length > 0) runs.push(current);
  return runs;
}

function mergeFunctionPieces(pieces: WordPiece[]): WordPiece[] {
  const merged: WordPiece[] = [];
  for (const piece of pieces) {
    if (merged.length > 0 && isFunctionWord(piece.text)) merged[merged.length - 1] = joinWordPieces(merged[merged.length - 1], piece);
    else merged.push(piece);
  }
  if (merged.length > 1 && isFunctionWord(merged[0].text)) {
    const [first, second, ...rest] = merged;
    return [joinWordPieces(first, second), ...rest];
  }
  return merged;
}

function joinWordPieces(left: WordPiece, right: WordPiece): WordPiece {
  const joiner = right.spacedBefore ? " " : "";
  const reading =
    left.reading || right.reading ? `${left.reading ?? left.text}${joiner}${right.reading ?? right.text}` : undefined;
  return {
    text: `${left.text}${joiner}${right.text}`,
    ...(reading ? { reading } : {}),
    punctBefore: left.punctBefore,
    spacedBefore: left.spacedBefore,
  };
}

function shrinkWordRuns(runs: WordPiece[][], max: number): WordPiece[][] {
  const total = runs.reduce((sum, run) => sum + run.length, 0);
  if (total <= max) return runs;
  if (runs.length === 1) return [distributeWordPieces(runs[0], max)];
  if (runs.length >= max) return runs;
  const lengths = runs.map((run) => run.length);
  const allocation = lengths.map(() => 1);
  let budget = max - runs.length;
  while (budget > 0) {
    let best = -1;
    let bestNeed = 0;
    for (let index = 0; index < runs.length; index += 1) {
      const need = lengths[index] - allocation[index];
      if (need > bestNeed) {
        bestNeed = need;
        best = index;
      }
    }
    if (best < 0 || bestNeed <= 0) break;
    allocation[best] += 1;
    budget -= 1;
  }
  return runs.map((run, index) => distributeWordPieces(run, allocation[index]));
}

function distributeWordPieces(pieces: WordPiece[], groups: number): WordPiece[] {
  if (pieces.length === 0) return [];
  if (groups <= 1) return [pieces.reduce((left, right) => joinWordPieces(left, right))];
  const count = Math.max(1, Math.min(groups, pieces.length));
  const base = Math.floor(pieces.length / count);
  let extra = pieces.length % count;
  const out: WordPiece[] = [];
  let index = 0;
  for (let group = 0; group < count; group += 1) {
    const size = base + (extra > 0 ? 1 : 0);
    if (extra > 0) extra -= 1;
    const slice = pieces.slice(index, index + size);
    out.push(slice.reduce((left, right) => joinWordPieces(left, right)));
    index += size;
  }
  return out;
}

function foldAtoms(atoms: Atom[]): { pieces: string[]; suffix: string } {
  const copy = [...atoms];
  let suffix = "";
  while (copy.length > 0) {
    const last = copy[copy.length - 1];
    if (last.kind === "space") break;
    if (last.kind === "punct" && TERMINAL_PUNCT.test(last.text)) {
      suffix = last.text + suffix;
      copy.pop();
      continue;
    }
    if (last.kind === "word") {
      const match = last.text.match(TERMINAL_PUNCT);
      if (match && match.index != null && match.index > 0) {
        suffix = last.text.slice(match.index) + suffix;
        copy[copy.length - 1] = { ...last, text: last.text.slice(0, match.index) };
      }
    }
    break;
  }
  const pieces: string[] = [];
  let pending = "";
  for (const atom of copy) {
    if (atom.kind === "word") {
      pieces.push(pending + atom.text);
      pending = "";
      continue;
    }
    if (pieces.length > 0) pieces[pieces.length - 1] += atom.text;
    else pending += atom.text;
  }
  if (pending && pieces.length > 0) pieces[pieces.length - 1] += pending;
  return { pieces, suffix };
}

function coreText(text: string): string {
  return text.replace(/^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu, "");
}

function isFunctionWord(text: string): boolean {
  const core = coreText(text);
  if (!core) return false;
  if (JP_FUNCTION.has(core)) return true;
  return EN_FUNCTION.has(core.toLowerCase());
}

function scriptOf(text: string): "cjk" | "latin" | "other" {
  if (/[\u3040-\u30ff\u4e00-\u9faf]/u.test(text)) return "cjk";
  if (/[A-Za-z]/u.test(text)) return "latin";
  return "other";
}

function scoreSegment(segment: ListeningSegment): number {
  const duration = segment.endMs - segment.startMs;
  const line = segment.line.trim();
  const words = countWords(line);
  let score = 0;
  if (duration >= 2200 && duration <= 9000) score += 5;
  if ([...line].length >= 8 || words >= 4) score += 3;
  if (isFiller(line)) score -= 12;
  if (segment.challenge?.target) score += 6;
  if (hasTerms(segment.terms)) score += 3;
  if (segment.tokens?.some((token) => token.text.trim() !== "")) score += 2;
  return score;
}

function countWords(line: string): number {
  const latin = line.match(/[A-Za-z0-9]+(?:['’][A-Za-z0-9]+)?/g) ?? [];
  if (latin.length > 0 && !/[\u3040-\u30ff\u4e00-\u9faf]/u.test(line)) return latin.length;
  return (line.match(/[\u3040-\u30ff\u4e00-\u9faf]+|[A-Za-z0-9]+/g) ?? []).length;
}

function hasTerms(terms: ListeningSegment["terms"]): boolean {
  if (!terms) return false;
  if (Array.isArray(terms)) return terms.length > 0;
  return Object.values(terms).some((list) => Array.isArray(list) && list.length > 0);
}

function isFiller(line: string): boolean {
  const normalized = line.normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
  return FILLERS.has(normalized);
}

type DictationChunk = { text: string; forms: string[] };

function dictationChunks(
  segment: Pick<ListeningSegment, "line" | "tokens">,
  glossary: GlossaryMap | undefined,
  language: string | undefined,
): DictationChunk[] {
  if (segment.tokens && segment.tokens.length > 0) {
    return segment.tokens.flatMap((token) => {
      const text = coreText(token.text);
      if (!text) return [];
      const forms = [normalizeCompact(text)];
      const reading = token.ref ? glossary?.[token.ref]?.reading : undefined;
      if (reading) forms.push(normalizeCompact(reading));
      return [{ text, forms: [...new Set(forms.filter((form) => form !== ""))] }];
    });
  }
  return wordCores(segment, language).map((text) => ({ text, forms: [normalizeCompact(text)] }));
}

function kanaExpandedLine(line: string, tokens: TextToken[] | undefined, glossary: GlossaryMap | undefined): string | null {
  if (!tokens || tokens.length === 0 || !glossary) return null;
  const replaced = tokens.some((token) => {
    const reading = token.ref ? glossary[token.ref]?.reading : undefined;
    return Boolean(reading && reading !== token.text);
  });
  if (!replaced) return null;
  const concatenated = tokens.map((token) => token.text).join("");
  if (concatenated === line) {
    return tokens.map((token) => (token.ref && glossary[token.ref]?.reading) || token.text).join("");
  }
  let cursor = 0;
  let expanded = "";
  for (const token of tokens) {
    const at = line.indexOf(token.text, cursor);
    if (at < 0) return null;
    expanded += line.slice(cursor, at);
    expanded += (token.ref && glossary[token.ref]?.reading) || token.text;
    cursor = at + token.text.length;
  }
  return expanded + line.slice(cursor);
}

function alignSpaced(chunks: DictationChunk[], normalizedInput: string): Array<{ text: string; matched: boolean }> {
  const inputParts = normalizedInput.split(" ").filter(Boolean);
  return chunks.map((chunk, index) => ({
    text: chunk.text,
    matched: inputParts[index] !== undefined && chunk.forms.includes(inputParts[index].replace(/ /g, "")),
  }));
}

function alignCompact(chunks: DictationChunk[], inputCompact: string): Array<{ text: string; matched: boolean }> {
  let rest = inputCompact;
  const matched: Array<{ text: string; matched: boolean }> = [];
  for (let index = 0; index < chunks.length; index += 1) {
    const forms = chunks[index].forms.filter((form) => form !== "");
    const hit = forms.find((form) => rest.startsWith(form));
    if (hit) {
      matched.push({ text: chunks[index].text, matched: true });
      rest = rest.slice(hit.length);
      continue;
    }
    matched.push({ text: chunks[index].text, matched: false });
    const skip = nextAnchor(chunks, index + 1, rest);
    if (skip > 0) rest = rest.slice(skip);
  }
  return matched;
}

function nextAnchor(chunks: DictationChunk[], start: number, rest: string): number {
  for (let index = start; index < chunks.length; index += 1) {
    let nearest = -1;
    for (const form of chunks[index].forms) {
      if (!form) continue;
      const at = rest.indexOf(form);
      if (at > 0 && (nearest === -1 || at < nearest)) nearest = at;
    }
    if (nearest > 0) return nearest;
  }
  return -1;
}

function normalizeLoose(value: string): string {
  return katakanaToHiragana(value.normalize("NFKC"))
    .toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function normalizeBlockText(value: string): string {
  return normalizeLoose(value).replace(/ /g, "");
}

function normalizeCompact(value: string): string {
  return normalizeLoose(value).replace(/ /g, "");
}

function katakanaToHiragana(value: string): string {
  return value.replace(/[\u30a1-\u30f6]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0x60));
}

function shuffleTiles(tiles: WordTile[], seed: string): WordTile[] {
  const shuffled = shuffle(tiles, seed);
  if (tiles.length > 1 && shuffled.every((tile, index) => tile.text === tiles[index].text)) {
    const swapped = [...shuffled];
    [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
    return swapped;
  }
  return shuffled;
}

function shuffle<T>(items: T[], seed: string): T[] {
  const next = [...items];
  const random = mulberry32(hashString(seed));
  for (let index = next.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [next[index], next[swap]] = [next[swap], next[index]];
  }
  return next;
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let next = state;
    next = Math.imul(next ^ (next >>> 15), next | 1);
    next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}
