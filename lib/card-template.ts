import { LocalizedError } from "./i18n";

export type CardRenderer = "choice" | "read" | "composite";

/** A layout document fetched from the template CDN (or same-origin /templates). */
export type CardTemplate = {
  template_id: string;
  version: number;
  renderer: CardRenderer;
  /** Maps a slot name to a key inside the card data bag. */
  binds: Record<string, string>;
};

const cache = new Map<string, Promise<CardTemplate>>();

function templateBase(): string {
  return (process.env.NEXT_PUBLIC_TEMPLATE_BASE_URL ?? "").replace(/\/$/, "");
}

export function templateUrl(templateId: string, version: number): string {
  return `${templateBase()}/templates/${templateId}/${version}.json`;
}

export function loadCardTemplate(templateId: string, version: number): Promise<CardTemplate> {
  const key = `${templateId}@${version}`;
  const existing = cache.get(key);
  if (existing) return existing;
  const pending = fetch(templateUrl(templateId, version)).then(async (res) => {
    if (!res.ok) throw new LocalizedError("errors.templateFetchFailed", { key, status: res.status });
    return (await res.json()) as CardTemplate;
  });
  cache.set(key, pending);
  return pending;
}

export function boundValue(data: Record<string, unknown>, binds: Record<string, string>, slot: string): unknown {
  const key = binds[slot];
  if (!key) return undefined;
  return data[key];
}
