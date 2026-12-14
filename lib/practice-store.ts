export type CompositeTaskAnswer =
  | { kind: "single_choice"; choice: string }
  | { kind: "cloze"; picks: Record<string, string> };

export type CompositePracticeState = {
  step: number;
  grades: Record<string, boolean>;
  answers: Record<string, CompositeTaskAnswer>;
  locks: Record<string, true>;
  unlockedEarly: boolean;
  updatedAt: number;
};

type PracticeMap = Record<string, CompositePracticeState>;

export type StorageLike = Pick<Storage, "getItem" | "setItem">;

const KEY = "listenfeed.practice.v1";
const MAX_ENTRIES = 500;
const PRUNE_TO = 400;

function defaultStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function readAll(storage: StorageLike | null): PracticeMap {
  if (!storage) return {};
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as PracticeMap;
  } catch {
    return {};
  }
}

function writeAll(map: PracticeMap, storage: StorageLike | null): void {
  if (!storage) return;
  try {
    storage.setItem(KEY, JSON.stringify(map));
  } catch {
    // Ignore quota / private-mode storage errors; in-memory practice still works.
  }
}

function prune(map: PracticeMap): PracticeMap {
  const ids = Object.keys(map);
  if (ids.length <= MAX_ENTRIES) return map;
  const sorted = ids.sort((a, b) => (map[a]?.updatedAt ?? 0) - (map[b]?.updatedAt ?? 0));
  const drop = sorted.slice(0, ids.length - PRUNE_TO);
  const next = { ...map };
  for (const id of drop) delete next[id];
  return next;
}

function normalizeState(raw: unknown): CompositePracticeState | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const step = Number.isInteger(row.step) && (row.step as number) >= 0 ? (row.step as number) : 0;

  const grades: Record<string, boolean> = {};
  if (row.grades && typeof row.grades === "object" && !Array.isArray(row.grades)) {
    for (const [k, v] of Object.entries(row.grades as Record<string, unknown>)) {
      if (typeof v === "boolean") grades[k] = v;
    }
  }

  const answers: Record<string, CompositeTaskAnswer> = {};
  if (row.answers && typeof row.answers === "object" && !Array.isArray(row.answers)) {
    for (const [k, v] of Object.entries(row.answers as Record<string, unknown>)) {
      if (!v || typeof v !== "object" || Array.isArray(v)) continue;
      const entry = v as Record<string, unknown>;
      if (entry.kind === "single_choice" && typeof entry.choice === "string" && entry.choice !== "") {
        answers[k] = { kind: "single_choice", choice: entry.choice };
      } else if (entry.kind === "cloze" && entry.picks && typeof entry.picks === "object" && !Array.isArray(entry.picks)) {
        const picks: Record<string, string> = {};
        for (const [blankId, picked] of Object.entries(entry.picks as Record<string, unknown>)) {
          if (typeof picked === "string" && picked !== "") picks[blankId] = picked;
        }
        answers[k] = { kind: "cloze", picks };
      }
    }
  }

  const locks: Record<string, true> = {};
  if (row.locks && typeof row.locks === "object" && !Array.isArray(row.locks)) {
    for (const [k, v] of Object.entries(row.locks as Record<string, unknown>)) {
      if (v === true) locks[k] = true;
    }
  }

  const unlockedEarly = row.unlockedEarly === true;
  const updatedAt = typeof row.updatedAt === "number" && Number.isFinite(row.updatedAt) ? row.updatedAt : 0;

  return { step, grades, answers, locks, unlockedEarly, updatedAt };
}

export function loadPracticeState(
  feedId: string,
  storage: StorageLike | null = defaultStorage(),
): CompositePracticeState | null {
  if (!feedId) return null;
  const all = readAll(storage);
  return normalizeState(all[feedId]);
}

export function savePracticeState(
  feedId: string,
  state: Omit<CompositePracticeState, "updatedAt">,
  storage: StorageLike | null = defaultStorage(),
  now = Date.now(),
): void {
  if (!feedId) return;
  const all = readAll(storage);
  all[feedId] = { ...state, updatedAt: now };
  writeAll(prune(all), storage);
}

export function clearPracticeState(
  feedId: string,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!feedId) return;
  const all = readAll(storage);
  if (!(feedId in all)) return;
  delete all[feedId];
  writeAll(all, storage);
}
