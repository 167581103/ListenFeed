import type { PublishedItem } from "./feed-types";
import type { CardLearningRecord } from "./learning-store";

export type SeenEntry = { t: number };
export type SeenMap = Record<string, SeenEntry>;

export type PickResult =
  | { kind: "item"; item: PublishedItem; cycle: boolean }
  | { kind: "need-more" }
  | { kind: "none" };

export type PickOptions = {
  /** How many most-recently-shown ids to avoid replaying back-to-back. */
  avoidRecent?: number;
};

/**
 * Decide the next item to show, given everything currently loaded.
 *
 * Two phases, matching the product rule:
 *  1. Unseen-first: never repeat within a cycle. Freshest (highest seq) wins so
 *     newly published content surfaces immediately.
 *  2. Cycle (everything loaded has been seen): replay least-recently-seen first,
 *     skipping the most recent `avoidRecent` items so nothing repeats back-to-back.
 *
 * `morePages` lets the caller lazily load more before falling into a cycle:
 * when unseen candidates are exhausted but more pages exist, we ask for more.
 */
export function pickNext(
  pool: PublishedItem[],
  seen: SeenMap,
  queued: ReadonlySet<string>,
  recent: readonly string[],
  morePages: boolean,
  opts: PickOptions = {},
): PickResult {
  const avoidRecent = opts.avoidRecent ?? 3;

  const unseen = pool.filter((i) => !seen[i.id] && !queued.has(i.id));
  if (unseen.length > 0) {
    // Freshest first.
    unseen.sort((a, b) => b.seq - a.seq);
    return { kind: "item", item: unseen[0], cycle: false };
  }

  if (morePages) return { kind: "need-more" };

  // Cycle: least-recently-seen first, skipping the last few shown.
  const recentSet = new Set(recent.slice(-avoidRecent));
  const byLeastRecent = (a: PublishedItem, b: PublishedItem) =>
    (seen[a.id]?.t ?? 0) - (seen[b.id]?.t ?? 0);

  // Prefer items neither still queued in the buffer nor shown very recently.
  const preferred = pool
    .filter((i) => !queued.has(i.id) && !recentSet.has(i.id))
    .sort(byLeastRecent);
  if (preferred.length > 0) return { kind: "item", item: preferred[0], cycle: true };

  // Then allow items already queued in the buffer, but still avoid the ones shown
  // most recently (keeps larger libraries from repeating back-to-back).
  const notRecent = pool.filter((i) => !recentSet.has(i.id)).sort(byLeastRecent);
  if (notRecent.length > 0) return { kind: "item", item: notRecent[0], cycle: true };

  // Last resort (e.g. a single-item library): repeat the least-recently-seen so
  // the feed always stays scrollable, even if that means a back-to-back repeat.
  const anyItem = [...pool].sort(byLeastRecent);
  if (anyItem.length > 0) return { kind: "item", item: anyItem[0], cycle: true };

  return { kind: "none" };
}

function compareSeq(a: PublishedItem, b: PublishedItem): number {
  return a.seq - b.seq || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Ascending seq. `startCardId` is a resume index; episodes before it stay in the list. */
export function orderSequentialPool(pool: PublishedItem[], startCardId?: string | null): PublishedItem[] {
  const ordered = [...pool].sort(compareSeq);
  const startIndex = sequentialStartIndex(ordered, startCardId);
  return [...ordered.slice(0, startIndex), ...ordered.slice(startIndex)];
}

/** Index of `startCardId` in a seq-ordered pool. A missing cursor starts at 0. */
export function sequentialStartIndex(ordered: PublishedItem[], startCardId?: string | null): number {
  if (!startCardId) return 0;
  const index = ordered.findIndex((item) => item.id === startCardId);
  return index < 0 ? 0 : index;
}

/**
 * Interactive pool order: unseen cards first, then cards with hard sentences or
 * unfinished listening. When every loaded card is finished, selection falls through to `pickNext`.
 */
export function pickNextInteractive(
  pool: PublishedItem[],
  records: Record<string, CardLearningRecord>,
  seen: SeenMap,
  queued: ReadonlySet<string>,
  recent: readonly string[],
  morePages: boolean,
  opts: PickOptions = {},
): PickResult {
  const avoidRecent = opts.avoidRecent ?? 3;
  const recentSet = new Set(recent.slice(-avoidRecent));
  const priority = pool.filter((item) => {
    if (queued.has(item.id)) return false;
    const record = records[item.id];
    const hard = (record?.hardSentences.length ?? 0) > 0;
    const unfinished = record?.listeningCompleted !== true;
    return hard || unfinished;
  });
  const notRecent = priority.filter((item) => !recentSet.has(item.id));
  const candidates = notRecent.length > 0 ? notRecent : priority;
  if (candidates.length > 0) {
    candidates.sort((a, b) => {
      const unseenA = seen[a.id] ? 1 : 0;
      const unseenB = seen[b.id] ? 1 : 0;
      if (unseenA !== unseenB) return unseenA - unseenB;
      const hardA = (records[a.id]?.hardSentences.length ?? 0) > 0 ? 0 : 1;
      const hardB = (records[b.id]?.hardSentences.length ?? 0) > 0 ? 0 : 1;
      if (hardA !== hardB) return hardA - hardB;
      const hardCount = (records[b.id]?.hardSentences.length ?? 0) - (records[a.id]?.hardSentences.length ?? 0);
      if (hardCount !== 0) return hardCount;
      return b.seq - a.seq;
    });
    const item = candidates[0];
    return { kind: "item", item, cycle: Boolean(seen[item.id]) };
  }
  return pickNext(pool, seen, queued, recent, morePages, opts);
}
