export type ListeningPracticeMode = "word_tiles" | "keyword_cloze" | "dictation" | "blind";

export type CardLearningRecord = {
  understoodSentences: number[];
  hardSentences: number[];
  listeningCompleted: boolean;
  playCount: number;
  lastPlayedAt: number;
  completedAt?: number;
  updatedAt: number;
};

export type StorageLike = Pick<Storage, "getItem" | "setItem">;

const RECORDS_KEY = "listenfeed.learning.v1";
const MODE_KEY = "listenfeed.listeningMode.v1";
const AUTO_ADVANCE_KEY = "listenfeed.autoAdvance.v1";
const CURSOR_KEY = "listenfeed.poolCursor.v1";
const MAX_ENTRIES = 500;
const PRUNE_TO = 400;

const LISTENING_MODES: readonly ListeningPracticeMode[] = ["word_tiles", "keyword_cloze", "dictation", "blind"];
export const DEFAULT_LISTENING_MODE: ListeningPracticeMode = "word_tiles";

function defaultStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function emptyRecord(): CardLearningRecord {
  return {
    understoodSentences: [],
    hardSentences: [],
    listeningCompleted: false,
    playCount: 0,
    lastPlayedAt: 0,
    updatedAt: 0,
  };
}

function readJson(storage: StorageLike | null, key: string): unknown {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeJson(storage: StorageLike | null, key: string, value: unknown): void {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Quota and private-mode failures leave the in-memory record usable.
  }
}

function integerList(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<number>();
  for (const entry of value) {
    if (typeof entry === "number" && Number.isInteger(entry) && entry >= 0) seen.add(entry);
  }
  return [...seen].sort((a, b) => a - b);
}

function normalizeRecord(raw: unknown): CardLearningRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const understoodSentences = integerList(row.understoodSentences);
  const hardSentences = integerList(row.hardSentences);
  const playCount = typeof row.playCount === "number" && Number.isInteger(row.playCount) && row.playCount > 0 ? row.playCount : 0;
  const lastPlayedAt = typeof row.lastPlayedAt === "number" && Number.isFinite(row.lastPlayedAt) ? row.lastPlayedAt : 0;
  const updatedAt = typeof row.updatedAt === "number" && Number.isFinite(row.updatedAt) ? row.updatedAt : 0;
  const listeningCompleted = row.listeningCompleted === true;
  const record: CardLearningRecord = {
    understoodSentences,
    hardSentences,
    listeningCompleted,
    playCount,
    lastPlayedAt,
    updatedAt,
  };
  if (typeof row.completedAt === "number" && Number.isFinite(row.completedAt)) record.completedAt = row.completedAt;
  return record;
}

function readRecords(storage: StorageLike | null): Record<string, CardLearningRecord> {
  const parsed = readJson(storage, RECORDS_KEY);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const records: Record<string, CardLearningRecord> = {};
  for (const [id, value] of Object.entries(parsed)) {
    const record = normalizeRecord(value);
    if (record) records[id] = record;
  }
  return records;
}

function prune(records: Record<string, CardLearningRecord>): Record<string, CardLearningRecord> {
  const ids = Object.keys(records);
  if (ids.length <= MAX_ENTRIES) return records;
  const sorted = ids.sort((a, b) => (records[a]?.updatedAt ?? 0) - (records[b]?.updatedAt ?? 0));
  const drop = sorted.slice(0, ids.length - PRUNE_TO);
  const next = { ...records };
  for (const id of drop) delete next[id];
  return next;
}

function writeRecords(records: Record<string, CardLearningRecord>, storage: StorageLike | null): void {
  writeJson(storage, RECORDS_KEY, prune(records));
}

function isSentenceIndex(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

export function loadAllLearningRecords(
  storage: StorageLike | null = defaultStorage(),
): Record<string, CardLearningRecord> {
  return readRecords(storage);
}

export function loadLearningRecord(feedId: string, storage: StorageLike | null = defaultStorage()): CardLearningRecord {
  if (!feedId) return emptyRecord();
  return readRecords(storage)[feedId] ?? emptyRecord();
}

export function recordSentenceUnderstood(
  feedId: string,
  sentenceIndex: number,
  totalSentences: number,
  storage: StorageLike | null = defaultStorage(),
  now = Date.now(),
): CardLearningRecord {
  const current = loadLearningRecord(feedId, storage);
  if (!feedId || !isSentenceIndex(sentenceIndex)) return current;
  if (totalSentences > 0 && sentenceIndex >= totalSentences) return current;
  const understoodSentences = integerList([...current.understoodSentences, sentenceIndex]);
  const listeningCompleted = totalSentences > 0 && understoodSentences.length >= totalSentences;
  const next: CardLearningRecord = {
    ...current,
    understoodSentences,
    listeningCompleted: current.listeningCompleted || listeningCompleted,
    updatedAt: now,
  };
  if (listeningCompleted && next.completedAt == null) next.completedAt = now;
  const all = readRecords(storage);
  all[feedId] = next;
  writeRecords(all, storage);
  return next;
}

export function toggleHardSentence(
  feedId: string,
  sentenceIndex: number,
  force?: boolean,
  storage: StorageLike | null = defaultStorage(),
  now = Date.now(),
): CardLearningRecord {
  const current = loadLearningRecord(feedId, storage);
  if (!feedId || !isSentenceIndex(sentenceIndex)) return current;
  const has = current.hardSentences.includes(sentenceIndex);
  const mark = force === undefined ? !has : force;
  const hardSentences = mark
    ? integerList([...current.hardSentences, sentenceIndex])
    : current.hardSentences.filter((index) => index !== sentenceIndex);
  const next: CardLearningRecord = { ...current, hardSentences, updatedAt: now };
  const all = readRecords(storage);
  all[feedId] = next;
  writeRecords(all, storage);
  return next;
}

export function recordCardPlayed(
  feedId: string,
  storage: StorageLike | null = defaultStorage(),
  now = Date.now(),
): CardLearningRecord {
  const current = loadLearningRecord(feedId, storage);
  if (!feedId) return current;
  const next: CardLearningRecord = {
    ...current,
    playCount: current.playCount + 1,
    lastPlayedAt: now,
    updatedAt: now,
  };
  const all = readRecords(storage);
  all[feedId] = next;
  writeRecords(all, storage);
  return next;
}

export function clearCardLearning(feedId: string, storage: StorageLike | null = defaultStorage()): void {
  if (!feedId) return;
  const all = readRecords(storage);
  if (!(feedId in all)) return;
  delete all[feedId];
  writeRecords(all, storage);
}

export function loadListeningMode(storage: StorageLike | null = defaultStorage()): ListeningPracticeMode {
  const parsed = readJson(storage, MODE_KEY);
  return typeof parsed === "string" && (LISTENING_MODES as readonly string[]).includes(parsed)
    ? (parsed as ListeningPracticeMode)
    : DEFAULT_LISTENING_MODE;
}

export function saveListeningMode(mode: ListeningPracticeMode, storage: StorageLike | null = defaultStorage()): void {
  if (!(LISTENING_MODES as readonly string[]).includes(mode)) return;
  writeJson(storage, MODE_KEY, mode);
}

export function loadAutoAdvance(storage: StorageLike | null = defaultStorage()): boolean {
  const parsed = readJson(storage, AUTO_ADVANCE_KEY);
  return parsed === true;
}

export function saveAutoAdvance(enabled: boolean, storage: StorageLike | null = defaultStorage()): void {
  writeJson(storage, AUTO_ADVANCE_KEY, enabled === true);
}

export function loadPoolCursor(poolKey: string, storage: StorageLike | null = defaultStorage()): string | null {
  if (!poolKey) return null;
  const parsed = readJson(storage, CURSOR_KEY);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const cardId = (parsed as Record<string, unknown>)[poolKey];
  return typeof cardId === "string" && cardId !== "" ? cardId : null;
}

export function savePoolCursor(poolKey: string, cardId: string, storage: StorageLike | null = defaultStorage()): void {
  if (!poolKey) return;
  const parsed = readJson(storage, CURSOR_KEY);
  const cursors: Record<string, string> =
    parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? Object.fromEntries(
          Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1] !== ""),
        )
      : {};
  if (cardId) cursors[poolKey] = cardId;
  else delete cursors[poolKey];
  writeJson(storage, CURSOR_KEY, cursors);
}
