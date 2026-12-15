import type { PublishedItem, TranscriptLine } from "./feed-types";
import { DEFAULT_LOCALE, resolveLocalizedText } from "./i18n";
import { isTemplateId, type PresentationKind } from "./template-schemas";
import type { GlossaryMap } from "./word-lookup";

/**
 * What one feed slide hands to a card template.
 * The shell owns playback. The template only receives this data bag.
 * Published snapshots carry templateId and data directly; legacy snapshots
 * without a supported templateId are projected into choice@1 or composite@1.
 */
export type CardInstance = {
  feedId: string;
  seq: number;
  templateId: string;
  templateVersion: number;
  durationMs: number;
  audio: { mp3: string; webm?: string };
  transcript: TranscriptLine[];
  data: Record<string, unknown>;
  glossary?: GlossaryMap;
  language?: string;
};

export function toCardInstance(item: PublishedItem): CardInstance {
  const base = {
    feedId: item.id,
    seq: item.seq,
    durationMs: item.durationMs,
    audio: item.audio,
    transcript: item.transcript,
    ...(item.glossary ? { glossary: item.glossary } : {}),
    ...(item.features?.language ? { language: item.features.language } : {}),
  };
  if (item.data && item.templateId && isTemplateId(item.templateId) && item.templateVersion != null) {
    return {
      ...base,
      templateId: item.templateId,
      templateVersion: item.templateVersion,
      data: item.data,
    };
  }

  const legacyRead = item.templateId === "read" && item.data != null;
  const reading =
    legacyRead ||
    item.learningMode === "sentence-listening" ||
    (item.options.length === 0 && item.transcript.length > 0);

  if (reading) {
    const blocks = legacyRead && Array.isArray(item.data?.blocks) ? item.data.blocks : [];
    const title = legacyRead && item.data?.title != null ? item.data.title : item.question;
    const notes = legacyRead && item.data?.notes != null ? item.data.notes : item.notes;
    return {
      ...base,
      templateId: "composite",
      templateVersion: 1,
      data: {
        title,
        presentation: {
          kind: inferPresentationKind(item, blocks),
          blocks,
          ...(notes != null ? { notes } : {}),
        },
        tasks: [],
      },
    };
  }

  return {
    ...base,
    templateId: "choice",
    templateVersion: 1,
    data: {
      title: item.question,
      options: item.options,
      answerId: item.answerId,
      revealRatio: 0.68,
    },
  };
}

function inferPresentationKind(item: PublishedItem, blocks: unknown[]): PresentationKind {
  if (item.features?.format === "dialogue") return "dialogue";
  const speakers = new Set<string>();
  for (const line of item.transcript) {
    const name = resolveLocalizedText(line.speaker, DEFAULT_LOCALE).trim();
    if (name) speakers.add(name);
  }
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    const name = resolveLocalizedText((block as Record<string, unknown>).speaker, DEFAULT_LOCALE).trim();
    if (name) speakers.add(name);
  }
  return speakers.size >= 2 ? "dialogue" : "article";
}
