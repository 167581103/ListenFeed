import type { PublishedItem } from "./feed-types";
import type { CardLearningRecord } from "./learning-store";
import type { PoolMode } from "./pool-snapshot";

export const SMART_POOL_SLUGS = ["@challenge", "@ambient", "@review"] as const;
export type SmartPoolSlug = (typeof SMART_POOL_SLUGS)[number];

export function isSmartPoolSlug(slug: string): slug is SmartPoolSlug {
  return (SMART_POOL_SLUGS as readonly string[]).includes(slug);
}

export function smartPoolMode(slug: SmartPoolSlug): PoolMode {
  if (slug === "@ambient") return "recommended";
  return "interactive";
}

export function smartPoolDefaultAutoAdvance(slug: SmartPoolSlug): boolean {
  return slug === "@ambient";
}

function bySeq(a: PublishedItem, b: PublishedItem): number {
  return a.seq - b.seq || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function isUnseen(record: CardLearningRecord | undefined): boolean {
  if (!record) return true;
  return record.playCount === 0 && record.understoodSentences.length === 0 && record.hardSentences.length === 0 && record.lastPlayedAt === 0 && !record.listeningCompleted;
}

export function filterSmartPoolItems(
  slug: SmartPoolSlug,
  items: PublishedItem[],
  records: Record<string, CardLearningRecord>,
): PublishedItem[] {
  if (slug === "@challenge") {
    const open = items.filter((item) => records[item.id]?.listeningCompleted !== true);
    const source = open.length > 0 ? open : items;
    return [...source].sort((a, b) => {
      const unseenA = isUnseen(records[a.id]) ? 0 : 1;
      const unseenB = isUnseen(records[b.id]) ? 0 : 1;
      if (unseenA !== unseenB) return unseenA - unseenB;
      const doneA = records[a.id]?.listeningCompleted === true ? 1 : 0;
      const doneB = records[b.id]?.listeningCompleted === true ? 1 : 0;
      if (doneA !== doneB) return doneA - doneB;
      return bySeq(a, b);
    });
  }

  if (slug === "@ambient") {
    return items
      .filter((item) => {
        const record = records[item.id];
        if (!record) return false;
        return record.listeningCompleted || record.understoodSentences.length > 0 || record.playCount > 0;
      })
      .sort(bySeq);
  }

  return items
    .filter((item) => (records[item.id]?.hardSentences.length ?? 0) > 0)
    .sort((a, b) => {
      const hard = (records[b.id]?.hardSentences.length ?? 0) - (records[a.id]?.hardSentences.length ?? 0);
      if (hard !== 0) return hard;
      const updated = (records[a.id]?.updatedAt ?? 0) - (records[b.id]?.updatedAt ?? 0);
      if (updated !== 0) return updated;
      return bySeq(a, b);
    });
}
