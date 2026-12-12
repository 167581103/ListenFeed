export type AudioPreloadMode = "auto" | "none";

/**
 * Preload only the active slide and the immediately following slide so the
 * initial render does not fan out concurrent audio requests for every buffered
 * card while still warming the next swipe.
 */
export function audioPreloadMode(index: number, activeIndex: number): AudioPreloadMode {
  if (activeIndex < 0) return index === 0 ? "auto" : "none";
  return index === activeIndex || index === activeIndex + 1 ? "auto" : "none";
}
