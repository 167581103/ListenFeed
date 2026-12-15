import type { LocalizedTerms, LocalizedText } from "./i18n/localized";
import type { GlossaryMap, TextToken } from "./word-lookup";

/**
 * The published-feed contract shared by the publish job (writer) and the client
 * (reader). This is the ONLY coupling point between the content pipeline (Neon +
 * content factory) and the static frontend: the backend keeps writing Neon and
 * uploading snapshots to R2, the frontend only ever reads these files from the
 * CDN. See README "Feed 发布契约".
 */

export type ListeningOption = {
  id: string;
  label: string;
};

export type LearningMode = "quiz" | "sentence-listening";

export type SentenceChallenge = {
  /** Exact substring inside TranscriptLine.line to blank out. */
  target: string;
  /** Contextual learner hint for the blank. */
  tip?: LocalizedText;
  /** Optional multiple-choice options including `target` (2 to 6 items). */
  choices?: string[];
};

export type TranscriptLine = {
  speaker: LocalizedText;
  line: string;
  /** Learner's-language meaning of this sentence. */
  translation?: LocalizedText;
  /** Proper nouns or expressions to notice in this sentence. */
  terms?: LocalizedTerms;
  /** Pre-segmented clickable spans whose text concatenates to `line`. */
  tokens?: TextToken[];
  /** Agent-curated keyword blank inside `line`. */
  challenge?: SentenceChallenge;
  /** Sentence start in the source audio. Required for precise listening mode. */
  startMs?: number;
  /** Sentence end in the source audio. Required for precise listening mode. */
  endMs?: number;
};

export function readSentenceChallenge(value: unknown, line: string): SentenceChallenge | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  if (typeof row.target !== "string" || row.target.trim() === "" || !line.includes(row.target)) return undefined;
  const challenge: SentenceChallenge = { target: row.target };
  if (typeof row.tip === "string") {
    if (row.tip.trim() !== "") challenge.tip = row.tip;
  } else if (row.tip && typeof row.tip === "object" && !Array.isArray(row.tip)) {
    const tip: Record<string, string> = {};
    for (const [key, entry] of Object.entries(row.tip)) {
      if (typeof entry === "string" && entry.trim() !== "") tip[key] = entry;
    }
    if (Object.keys(tip).length > 0) challenge.tip = tip as LocalizedText;
  }
  if (Array.isArray(row.choices)) {
    const choices = row.choices
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter((item) => item !== "");
    const unique = [...new Set(choices)];
    if (unique.length >= 2 && unique.length <= 6 && unique.includes(row.target)) challenge.choices = unique;
  }
  return challenge;
}

/**
 * Optional ranking/recommendation features. Reserved now, populated by the
 * content factory later; the client may use them for local re-ranking without
 * any change to this contract.
 */
export type FeedItemFeatures = {
  language?: string;
  locale?: string;
  accent?: string;
  /** CEFR level, e.g. "A2", "B1". */
  level?: string;
  /** Source-framework level that does not fit CEFR, e.g. "N5". */
  proficiency?: string;
  topic?: string;
  scenario?: string;
  format?: "dialogue" | "monologue";
  /** Words per minute. */
  speechRate?: number;
  qualityScore?: number;
  freshnessScore?: number;
};

export type FeedItemSource = {
  kind: string;
  agent?: string;
  url?: string;
};

/** One published listening item as served to the client. */
export type PublishedItem = {
  /** Stable content id (idempotent across republish); maps to Neon feed_items.slug. */
  id: string;
  /**
   * Global, monotonically increasing publish sequence. Defines feed order and
   * guarantees pages are append-only (older seqs never move to a new page).
   */
  seq: number;
  /** Content version, so the client can detect edited items. */
  version: number;
  /** Absent on older snapshots, which are quiz items. */
  learningMode?: LearningMode;
  question: string;
  /** Study notes for sentence listening. Quiz explanations stay off the snapshot. */
  notes?: LocalizedText;
  options: ListeningOption[];
  answerId: string;
  transcript: TranscriptLine[];
  durationMs: number;
  /**
   * Relative keys for public audio, or absolute signed URLs for a private pool.
   * webm is optional: an mp3-only upload still plays.
   */
  audio: { mp3: string; webm?: string };
  features?: FeedItemFeatures;
  visibility?: "public" | "private";
  tags?: string[];
  templateId?: string;
  templateVersion?: number;
  /** Present when the snapshot was published from a card template. */
  data?: Record<string, unknown>;
  /** Card-level mechanical glossary referenced by `transcript[].tokens` or `blocks[].tokens`. */
  glossary?: GlossaryMap;
  source?: FeedItemSource;
};

/** One immutable feed page (append-only, long-cached on the CDN). */
export type FeedPage = {
  page: number;
  pageSize: number;
  items: PublishedItem[];
};

/**
 * The small, frequently-updated pointer the client polls to discover new
 * content. Only this file is short-cached; pages stay immutable.
 */
export type FeedLatest = {
  catalogVersion: number;
  pageSize: number;
  /** Highest page index that exists (0-based). */
  latestPage: number;
  /** Total number of published items. */
  count: number;
  /** Highest seq published. */
  maxSeq: number;
  generatedAt: string;
};

export const FEED_DIR = "feed";
export const feedLatestKey = () => `${FEED_DIR}/latest.json`;
export const feedPageKey = (page: number) => `${FEED_DIR}/page-${String(page).padStart(5, "0")}.json`;
