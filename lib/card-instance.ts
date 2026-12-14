import type { PublishedItem, TranscriptLine } from "./feed-types";
import { DEFAULT_LOCALE, resolveLocalizedTerms, resolveLocalizedText } from "./i18n";
import { isTemplateId } from "./template-schemas";

/**
 * What one feed slide hands to a card template.
 * The shell owns playback. The template only receives this data bag.
 * Future snapshots can carry template_id and data directly; until then
 * published quiz and reading items are projected into the same shape.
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
};

type ReadBlock = {
  speaker: string;
  text: string;
  translation?: string;
  terms: string[];
};

export function toCardInstance(item: PublishedItem): CardInstance {
  const base = {
    feedId: item.id,
    seq: item.seq,
    durationMs: item.durationMs,
    audio: item.audio,
    transcript: item.transcript,
  };
  if (item.data && item.templateId && isTemplateId(item.templateId) && item.templateVersion != null) {
    return {
      ...base,
      templateId: item.templateId,
      templateVersion: item.templateVersion,
      data: item.data,
    };
  }
  const reading =
    item.learningMode === "sentence-listening" ||
    (item.options.length === 0 && item.transcript.length > 0);

  if (reading) {
    const blocks: ReadBlock[] = item.transcript.map((line) => ({
      speaker: resolveLocalizedText(line.speaker, DEFAULT_LOCALE),
      text: line.line,
      translation: line.translation == null ? undefined : resolveLocalizedText(line.translation, DEFAULT_LOCALE),
      terms: resolveLocalizedTerms(line.terms, DEFAULT_LOCALE),
    }));
    return {
      ...base,
      templateId: "read",
      templateVersion: 1,
      data: {
        title: item.question,
        blocks,
        notes: item.notes == null ? undefined : resolveLocalizedText(item.notes, DEFAULT_LOCALE),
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
