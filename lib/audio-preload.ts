export type AudioPreloadMode = "auto" | "none";

export type AudioTrackSet = {
  mp3: string;
  webm?: string;
};

/**
 * Preload only the active slide and the immediately following slide so the
 * initial render does not fan out concurrent audio requests for every buffered
 * card while still warming the next swipe.
 */
export function audioPreloadMode(index: number, activeIndex: number): AudioPreloadMode {
  if (activeIndex < 0) return index === 0 ? "auto" : "none";
  return index === activeIndex || index === activeIndex + 1 ? "auto" : "none";
}

/**
 * Always play the MP3 track directly. Every public and private card ships an
 * MP3, and avoiding WebM/Opus prevents Safari/WebKit from going silent after
 * the first cluster on opus streams with negative pre-skip timestamps.
 */
export function preferredAudioTrack(audio: AudioTrackSet): string {
  return audio.mp3;
}
