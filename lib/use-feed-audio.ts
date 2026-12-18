"use client";

import { useCallback, useEffect, useRef, useState, type AudioHTMLAttributes, type RefObject } from "react";
import { normalizePlaybackRate, type PlaybackRate } from "./audio-player";
import { decodeAudioUrlToPcm, slicePcmWindow, type DecodedPcm } from "./spectrum-pcm";

const SEGMENT_TOLERANCE_SEC = 0.03;
const BUFFER_DELAY_MS = 150;
const DEFAULT_SEEK_STEP_SEC = 5;
const PLAYBACK_RATE_STORAGE_KEY = "listenfeed.playbackRate";

const MEDIA_ARTWORK: MediaImage[] = [
  { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
  { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
];

type DecodedTrack = DecodedPcm & {
  url: string;
};

export type FeedAudioMetadata = {
  title: string;
  artist?: string;
  album?: string;
};

function loadPlaybackRate(): PlaybackRate {
  try {
    const raw = localStorage.getItem(PLAYBACK_RATE_STORAGE_KEY);
    if (!raw) return 1;
    return normalizePlaybackRate(Number(raw));
  } catch {
    return 1;
  }
}

function savePlaybackRate(rate: PlaybackRate): void {
  try {
    localStorage.setItem(PLAYBACK_RATE_STORAGE_KEY, String(rate));
  } catch {
    // Ignore storage failures in private browsing or restricted contexts.
  }
}

function syncMediaSessionPosition(audio: HTMLAudioElement): void {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  const session = navigator.mediaSession;
  if (typeof session.setPositionState !== "function") return;
  const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
  if (duration <= 0) return;
  const position = Number.isFinite(audio.currentTime)
    ? Math.min(duration, Math.max(0, audio.currentTime))
    : 0;
  const playbackRate =
    Number.isFinite(audio.playbackRate) && audio.playbackRate > 0 ? audio.playbackRate : 1;
  try {
    session.setPositionState({ duration, playbackRate, position });
  } catch {
    // Ignore unsupported or transient position-state rejections.
  }
}

function setMediaSessionHandler(
  action: MediaSessionAction,
  handler: MediaSessionActionHandler | null,
): void {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  try {
    navigator.mediaSession.setActionHandler(action, handler);
  } catch {
    // Ignore browsers that do not support a specific MediaSessionAction.
  }
}

export type SeekOptions = {
  segmentEndMs?: number | null;
  autoplay?: boolean;
};

export type FeedAudioController = {
  progress: number;
  currentTimeMs: number;
  durationMs: number;
  playbackRate: PlaybackRate;
  playing: boolean;
  buffering: boolean;
  playBlocked: boolean;
  pausedAtSegmentEnd: boolean;
  playFull: () => void;
  playSegment: (startMs: number, endMs: number) => void;
  seek: (timeMs: number, options?: SeekOptions) => void;
  setPlaybackRate: (rate: number) => void;
  pause: () => void;
  resume: (options?: { clearSegment?: boolean }) => void;
  /** Reads latest raw mono PCM samples into `target` and returns sampleRate, or null if unavailable. */
  readSpectrumSamples: (target: Float32Array) => number | null;
};

/**
 * Shared single-<audio> controller for the entire feed.
 *
 * Keeps playback on the native HTMLAudioElement pipeline (never routing output
 * through AudioContext.createMediaElementSource) so iOS Safari / PWA and mobile
 * browsers keep playing reliably when locked or backgrounded. Foreground spectrum
 * samples are sliced from a sideband OfflineAudioContext decode of the active track.
 */
export function useFeedAudio({
  activeKey,
  activeUrl,
  nextUrl,
  paused,
  metadata,
  onEnded,
  onPrevTrack,
  onNextTrack,
}: {
  activeKey: string | null;
  activeUrl: string | null;
  nextUrl: string | null;
  paused: boolean;
  metadata?: FeedAudioMetadata | null;
  /** Fires when full-track playback reaches the end. Segment pauses do not end the track. */
  onEnded?: () => void;
  onPrevTrack?: () => void;
  onNextTrack?: () => void;
}): {
  audioRef: RefObject<HTMLAudioElement | null>;
  audioProps: AudioHTMLAttributes<HTMLAudioElement>;
  controller: FeedAudioController;
} {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const decodedPcmRef = useRef<DecodedTrack | null>(null);
  const loadedUrlRef = useRef<string | null>(null);
  const activeKeyRef = useRef<string | null>(null);
  const segmentEndRef = useRef<number | null>(null);
  const pendingSeekRef = useRef<number | null>(null);
  const pausedAtSegmentEndRef = useRef(false);
  const userPausedRef = useRef(false);
  const playTokenRef = useRef(0);
  const bufferTimerRef = useRef<number | null>(null);
  const warmedUrlsRef = useRef<Set<string>>(new Set());
  const onEndedRef = useRef(onEnded);
  const onPrevTrackRef = useRef(onPrevTrack);
  const onNextTrackRef = useRef(onNextTrack);

  useEffect(() => {
    onEndedRef.current = onEnded;
    onPrevTrackRef.current = onPrevTrack;
    onNextTrackRef.current = onNextTrack;
  }, [onEnded, onNextTrack, onPrevTrack]);

  const [playbackRate, setPlaybackRateState] = useState<PlaybackRate>(() => loadPlaybackRate());
  const playbackRateRef = useRef<PlaybackRate>(playbackRate);

  const [progress, setProgress] = useState(0);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [playBlocked, setPlayBlocked] = useState(false);
  const [pausedAtSegmentEnd, setPausedAtSegmentEnd] = useState(false);
  const [pageVisible, setPageVisible] = useState(() =>
    typeof document === "undefined" ? true : document.visibilityState !== "hidden",
  );

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisibilityChange = () => {
      setPageVisible(document.visibilityState !== "hidden");
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);

  // Decode the active track offline for foreground spectrum visualization only.
  useEffect(() => {
    if (!activeUrl) {
      decodedPcmRef.current = null;
      return;
    }
    if (decodedPcmRef.current?.url === activeUrl) return;
    decodedPcmRef.current = null;
    if (!pageVisible) return;

    const controller = new AbortController();
    void decodeAudioUrlToPcm(activeUrl, controller.signal).then((decoded) => {
      if (!decoded || controller.signal.aborted) return;
      decodedPcmRef.current = { url: activeUrl, ...decoded };
    });

    return () => controller.abort();
  }, [activeUrl, pageVisible]);

  const readSpectrumSamples = useCallback((target: Float32Array): number | null => {
    const audio = audioRef.current;
    const decoded = decodedPcmRef.current;
    if (!audio || !decoded || decoded.url !== loadedUrlRef.current) return null;
    return slicePcmWindow(decoded.samples, decoded.sampleRate, audio.currentTime, target);
  }, []);

  const cancelBufferTimer = useCallback(() => {
    if (bufferTimerRef.current !== null) {
      window.clearTimeout(bufferTimerRef.current);
      bufferTimerRef.current = null;
    }
  }, []);

  const clearBuffering = useCallback(() => {
    cancelBufferTimer();
    setBuffering(false);
  }, [cancelBufferTimer]);

  const scheduleBuffering = useCallback(() => {
    if (bufferTimerRef.current !== null) return;
    bufferTimerRef.current = window.setTimeout(() => {
      bufferTimerRef.current = null;
      setBuffering(true);
    }, BUFFER_DELAY_MS);
  }, []);

  const syncFromAudio = useCallback((audio: HTMLAudioElement) => {
    const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
    const cur = Number.isFinite(audio.currentTime) && audio.currentTime >= 0 ? audio.currentTime : 0;
    if (dur > 0) {
      setDurationMs(Math.round(dur * 1000));
      setProgress(Math.min(1, Math.max(0, cur / dur)));
    }
    setCurrentTimeMs(Math.round(cur * 1000));

    const end = segmentEndRef.current;
    if (end != null && !audio.paused && cur >= end - SEGMENT_TOLERANCE_SEC) {
      pausedAtSegmentEndRef.current = true;
      setPausedAtSegmentEnd(true);
      audio.pause();
    }
  }, []);

  const startPlayback = useCallback(
    (audio: HTMLAudioElement) => {
      const token = ++playTokenRef.current;
      userPausedRef.current = false;
      pausedAtSegmentEndRef.current = false;
      setPausedAtSegmentEnd(false);
      audio.playbackRate = playbackRateRef.current;
      if (audio.readyState < 3) scheduleBuffering();
      void audio
        .play()
        .then(() => {
          if (playTokenRef.current !== token) return;
          audio.playbackRate = playbackRateRef.current;
          setPlaying(!audio.paused && !audio.ended);
          setPlayBlocked(false);
          syncMediaSessionPosition(audio);
        })
        .catch(() => {
          if (playTokenRef.current !== token) return;
          clearBuffering();
          setPlaying(false);
          setPlayBlocked(true);
        });
    },
    [clearBuffering, scheduleBuffering],
  );

  const ensureLoaded = useCallback((audio: HTMLAudioElement, url: string) => {
    if (loadedUrlRef.current === url) return;
    audio.pause();
    audio.src = url;
    audio.playbackRate = playbackRateRef.current;
    audio.load();
    loadedUrlRef.current = url;
  }, []);

  const setPlaybackRate = useCallback((next: number) => {
    const normalized = normalizePlaybackRate(next);
    playbackRateRef.current = normalized;
    setPlaybackRateState(normalized);
    savePlaybackRate(normalized);
    if (audioRef.current) {
      audioRef.current.playbackRate = normalized;
      syncMediaSessionPosition(audioRef.current);
    }
  }, []);

  const playFull = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !activeUrl) return;
    segmentEndRef.current = null;
    pendingSeekRef.current = null;
    ensureLoaded(audio, activeUrl);
    if (audio.readyState >= 1) audio.currentTime = 0;
    setCurrentTimeMs(0);
    setProgress(0);
    startPlayback(audio);
  }, [activeUrl, ensureLoaded, startPlayback]);

  const playSegment = useCallback(
    (startMs: number, endMs: number) => {
      const audio = audioRef.current;
      if (!audio || !activeUrl) return;
      ensureLoaded(audio, activeUrl);
      segmentEndRef.current = endMs / 1000;
      const startSec = Math.max(0, startMs / 1000);
      if (audio.readyState >= 1) {
        pendingSeekRef.current = null;
        audio.currentTime = startSec;
      } else {
        pendingSeekRef.current = startSec;
      }
      setCurrentTimeMs(Math.max(0, Math.round(startMs)));
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setProgress(Math.min(1, Math.max(0, startSec / audio.duration)));
      }
      startPlayback(audio);
    },
    [activeUrl, ensureLoaded, startPlayback],
  );

  const seek = useCallback(
    (timeMs: number, options?: SeekOptions) => {
      const audio = audioRef.current;
      if (!audio || !activeUrl) return;
      ensureLoaded(audio, activeUrl);

      if (options && "segmentEndMs" in options) {
        segmentEndRef.current = options.segmentEndMs != null ? options.segmentEndMs / 1000 : null;
      }

      const rawSec = Number.isFinite(timeMs) ? Math.max(0, timeMs / 1000) : 0;
      const hasDuration = Number.isFinite(audio.duration) && audio.duration > 0;
      const clampedSec = hasDuration ? Math.min(rawSec, audio.duration) : rawSec;

      if (audio.readyState >= 1) {
        pendingSeekRef.current = null;
        audio.currentTime = clampedSec;
        syncMediaSessionPosition(audio);
      } else {
        pendingSeekRef.current = clampedSec;
      }

      pausedAtSegmentEndRef.current = false;
      setPausedAtSegmentEnd(false);
      setCurrentTimeMs(Math.round(clampedSec * 1000));
      if (hasDuration) {
        setProgress(Math.min(1, Math.max(0, clampedSec / audio.duration)));
      }

      if (options?.autoplay !== false) {
        startPlayback(audio);
      }
    },
    [activeUrl, ensureLoaded, startPlayback],
  );

  const pause = useCallback(() => {
    const audio = audioRef.current;
    userPausedRef.current = true;
    playTokenRef.current += 1;
    clearBuffering();
    setPlaying(false);
    audio?.pause();
    if (audio) syncMediaSessionPosition(audio);
  }, [clearBuffering]);

  const resume = useCallback(
    (options?: { clearSegment?: boolean }) => {
      const audio = audioRef.current;
      if (!audio || !activeUrl) return;
      ensureLoaded(audio, activeUrl);
      if (options?.clearSegment || pausedAtSegmentEndRef.current) {
        segmentEndRef.current = null;
      }
      pendingSeekRef.current = null;
      if (audio.ended) {
        audio.currentTime = 0;
        setCurrentTimeMs(0);
        setProgress(0);
      }
      startPlayback(audio);
    },
    [activeUrl, ensureLoaded, startPlayback],
  );

  // Sync lock-screen / control-center Media Session metadata & controls.
  const metaTitle = metadata?.title ?? "";
  const metaArtist = metadata?.artist ?? "ListenFeed";
  const metaAlbum = metadata?.album ?? "";

  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    if (!activeKey || !activeUrl) {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = "none";
      return;
    }
    if (typeof MediaMetadata !== "undefined") {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: metaTitle || "ListenFeed",
        artist: metaArtist,
        album: metaAlbum,
        artwork: MEDIA_ARTWORK,
      });
    }
  }, [activeKey, activeUrl, metaAlbum, metaArtist, metaTitle]);

  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    if (!activeKey || !activeUrl) {
      navigator.mediaSession.playbackState = "none";
      return;
    }
    navigator.mediaSession.playbackState = playing && !paused ? "playing" : "paused";
  }, [activeKey, activeUrl, paused, playing]);

  useEffect(() => {
    if (!activeKey || !activeUrl) {
      setMediaSessionHandler("play", null);
      setMediaSessionHandler("pause", null);
      setMediaSessionHandler("seekbackward", null);
      setMediaSessionHandler("seekforward", null);
      setMediaSessionHandler("seekto", null);
      setMediaSessionHandler("previoustrack", null);
      setMediaSessionHandler("nexttrack", null);
      return;
    }

    setMediaSessionHandler("play", () => {
      resume();
    });
    setMediaSessionHandler("pause", () => {
      pause();
    });
    setMediaSessionHandler("seekbackward", (details) => {
      const audio = audioRef.current;
      if (!audio) return;
      const step = details.seekOffset && details.seekOffset > 0 ? details.seekOffset : DEFAULT_SEEK_STEP_SEC;
      seek(Math.max(0, (audio.currentTime - step) * 1000), { autoplay: !audio.paused });
    });
    setMediaSessionHandler("seekforward", (details) => {
      const audio = audioRef.current;
      if (!audio) return;
      const step = details.seekOffset && details.seekOffset > 0 ? details.seekOffset : DEFAULT_SEEK_STEP_SEC;
      seek((audio.currentTime + step) * 1000, { autoplay: !audio.paused });
    });
    setMediaSessionHandler("seekto", (details) => {
      const audio = audioRef.current;
      if (!audio || typeof details.seekTime !== "number") return;
      seek(details.seekTime * 1000, { autoplay: !audio.paused });
    });
    setMediaSessionHandler("previoustrack", () => {
      onPrevTrackRef.current?.();
    });
    setMediaSessionHandler("nexttrack", () => {
      onNextTrackRef.current?.();
    });

    return () => {
      setMediaSessionHandler("play", null);
      setMediaSessionHandler("pause", null);
      setMediaSessionHandler("seekbackward", null);
      setMediaSessionHandler("seekforward", null);
      setMediaSessionHandler("seekto", null);
      setMediaSessionHandler("previoustrack", null);
      setMediaSessionHandler("nexttrack", null);
    };
  }, [activeKey, activeUrl, pause, resume, seek]);

  // Smoothly update playhead progress at display refresh rate while playing in foreground.
  useEffect(() => {
    if (!playing || paused || !pageVisible) return;
    let rafId = 0;
    const tick = () => {
      const audio = audioRef.current;
      if (audio) syncFromAudio(audio);
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [pageVisible, paused, playing, syncFromAudio]);

  // Switch track when the active slide changes.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!activeKey || !activeUrl) {
      audio.pause();
      cancelBufferTimer();
      return;
    }
    if (activeKeyRef.current === activeKey) return;
    activeKeyRef.current = activeKey;
    segmentEndRef.current = null;
    pendingSeekRef.current = null;
    pausedAtSegmentEndRef.current = false;
    userPausedRef.current = false;
    cancelBufferTimer();
    if (loadedUrlRef.current === activeUrl) {
      if (audio.readyState >= 1) audio.currentTime = 0;
      audio.playbackRate = playbackRateRef.current;
    } else {
      ensureLoaded(audio, activeUrl);
    }
    if (!paused) startPlayback(audio);
    const frame = window.requestAnimationFrame(() => {
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
      const cur = Number.isFinite(audio.currentTime) && audio.currentTime >= 0 ? audio.currentTime : 0;
      setDurationMs(Math.round(dur * 1000));
      setCurrentTimeMs(Math.round(cur * 1000));
      setProgress(dur > 0 ? Math.min(1, Math.max(0, cur / dur)) : 0);
      setPlaying(!audio.paused && !audio.ended);
      setBuffering(false);
      setPausedAtSegmentEnd(false);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeKey, activeUrl, cancelBufferTimer, ensureLoaded, paused, startPlayback]);

  // Pause while account drawer is open; resume when closed unless already finished or manually paused.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (paused) {
      audio.pause();
      cancelBufferTimer();
      return;
    }
    if (
      activeKey &&
      activeUrl &&
      loadedUrlRef.current === activeUrl &&
      audio.paused &&
      !audio.ended &&
      !pausedAtSegmentEndRef.current &&
      !userPausedRef.current &&
      !playBlocked
    ) {
      startPlayback(audio);
    }
  }, [activeKey, activeUrl, cancelBufferTimer, paused, playBlocked, startPlayback]);

  // Warm the next slide's MP3 into the browser HTTP cache using CORS to match <audio crossOrigin="anonymous">.
  useEffect(() => {
    if (!nextUrl || warmedUrlsRef.current.has(nextUrl)) return;
    warmedUrlsRef.current.add(nextUrl);
    void fetch(nextUrl, { mode: "cors", cache: "default" }).catch(() => {
      warmedUrlsRef.current.delete(nextUrl);
    });
  }, [nextUrl]);

  useEffect(() => {
    const audio = audioRef.current;
    return () => {
      cancelBufferTimer();
      audio?.pause();
      decodedPcmRef.current = null;
    };
  }, [cancelBufferTimer]);

  const audioProps: AudioHTMLAttributes<HTMLAudioElement> = {
    preload: "auto",
    crossOrigin: "anonymous",
    onLoadedMetadata: (event) => {
      const audio = event.currentTarget;
      audio.playbackRate = playbackRateRef.current;
      if (pendingSeekRef.current !== null) {
        audio.currentTime = pendingSeekRef.current;
        pendingSeekRef.current = null;
      }
      syncFromAudio(audio);
      syncMediaSessionPosition(audio);
    },
    onDurationChange: (event) => {
      syncFromAudio(event.currentTarget);
      syncMediaSessionPosition(event.currentTarget);
    },
    onWaiting: () => {
      if (!paused) scheduleBuffering();
    },
    onStalled: () => {
      if (!paused) scheduleBuffering();
    },
    onCanPlay: clearBuffering,
    onPlay: (event) => {
      const audio = event.currentTarget;
      audio.playbackRate = playbackRateRef.current;
      syncMediaSessionPosition(audio);
    },
    onPlaying: (event) => {
      clearBuffering();
      setPlaying(true);
      setPlayBlocked(false);
      syncMediaSessionPosition(event.currentTarget);
    },
    onPause: (event) => {
      clearBuffering();
      setPlaying(false);
      syncMediaSessionPosition(event.currentTarget);
    },
    onError: () => {
      clearBuffering();
      setPlaying(false);
    },
    onTimeUpdate: (event) => {
      syncFromAudio(event.currentTarget);
    },
    onEnded: (event) => {
      const audio = event.currentTarget;
      clearBuffering();
      setPlaying(false);
      setProgress(1);
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setCurrentTimeMs(Math.round(audio.duration * 1000));
      }
      syncMediaSessionPosition(audio);
      if (segmentEndRef.current == null) onEndedRef.current?.();
    },
  };

  return {
    audioRef,
    audioProps,
    controller: {
      progress,
      currentTimeMs,
      durationMs,
      playbackRate,
      playing: playing && !paused,
      buffering: buffering && !paused,
      playBlocked: playBlocked && !paused,
      pausedAtSegmentEnd,
      playFull,
      playSegment,
      seek,
      setPlaybackRate,
      pause,
      resume,
      readSpectrumSamples,
    },
  };
}
