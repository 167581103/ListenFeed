"use client";

import { useCallback, useEffect, useRef, useState, type AudioHTMLAttributes, type RefObject } from "react";
import { normalizePlaybackRate, type PlaybackRate } from "./audio-player";

const SEGMENT_TOLERANCE_SEC = 0.03;
const BUFFER_DELAY_MS = 150;
const PLAYBACK_RATE_STORAGE_KEY = "listenfeed.playbackRate";
const SPECTRUM_FFT_SIZE = 2048;

type AudioGraph = {
  context: AudioContext;
  analyser: AnalyserNode;
  connected: boolean;
};

function createWebAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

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
 * Reusing one <audio> element across slides keeps the user-gesture autoplay
 * unlock on iOS Safari alive after the first interaction, and avoids multiple
 * slides competing for the OS audio session when scrolling up or down.
 */
export function useFeedAudio({
  activeKey,
  activeUrl,
  nextUrl,
  paused,
}: {
  activeKey: string | null;
  activeUrl: string | null;
  nextUrl: string | null;
  paused: boolean;
}): {
  audioRef: RefObject<HTMLAudioElement | null>;
  audioProps: AudioHTMLAttributes<HTMLAudioElement>;
  controller: FeedAudioController;
} {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioGraphRef = useRef<AudioGraph | null>(null);
  const loadedUrlRef = useRef<string | null>(null);
  const activeKeyRef = useRef<string | null>(null);
  const segmentEndRef = useRef<number | null>(null);
  const pendingSeekRef = useRef<number | null>(null);
  const pausedAtSegmentEndRef = useRef(false);
  const userPausedRef = useRef(false);
  const playTokenRef = useRef(0);
  const bufferTimerRef = useRef<number | null>(null);
  const warmedUrlsRef = useRef<Set<string>>(new Set());

  const [playbackRate, setPlaybackRateState] = useState<PlaybackRate>(() => loadPlaybackRate());
  const playbackRateRef = useRef<PlaybackRate>(playbackRate);

  const [progress, setProgress] = useState(0);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [playBlocked, setPlayBlocked] = useState(false);
  const [pausedAtSegmentEnd, setPausedAtSegmentEnd] = useState(false);

  const attachAudioGraphIfRunning = useCallback((audio: HTMLAudioElement, graph: AudioGraph) => {
    if (graph.connected || graph.context.state !== "running") return;
    try {
      const source = graph.context.createMediaElementSource(audio);
      source.connect(graph.analyser);
      graph.analyser.connect(graph.context.destination);
      graph.connected = true;
    } catch {
      // Keep native <audio> playback intact if Web Audio connection is refused.
    }
  }, []);

  /**
   * Lazily sets up Web Audio analysis without ever muting native <audio> autoplay:
   * the MediaElementAudioSourceNode is only wired once AudioContext is running.
   */
  const ensureAudioGraph = useCallback(
    (audio: HTMLAudioElement) => {
      let graph = audioGraphRef.current;
      if (!graph) {
        const context = createWebAudioContext();
        if (!context) return;
        const analyser = context.createAnalyser();
        analyser.fftSize = SPECTRUM_FFT_SIZE;
        analyser.smoothingTimeConstant = 0.0;
        graph = { context, analyser, connected: false };
        audioGraphRef.current = graph;
      }

      if (graph.context.state === "running") {
        attachAudioGraphIfRunning(audio, graph);
        return;
      }

      if (graph.context.state === "suspended") {
        const activeGraph = graph;
        void activeGraph.context
          .resume()
          .then(() => {
            if (audioGraphRef.current !== activeGraph) return;
            attachAudioGraphIfRunning(audio, activeGraph);
          })
          .catch(() => {
            // AudioContext still awaits a user gesture; leave native <audio> untouched.
          });
      }
    },
    [attachAudioGraphIfRunning],
  );

  const readSpectrumSamples = useCallback((target: Float32Array): number | null => {
    const graph = audioGraphRef.current;
    if (!graph || !graph.connected || graph.context.state !== "running") return null;
    if (target.length < graph.analyser.fftSize) return null;
    graph.analyser.getFloatTimeDomainData(target as Float32Array<ArrayBuffer>);
    return graph.context.sampleRate;
  }, []);

  // Unlock suspended AudioContext on the first user gesture so spectrum lights up immediately.
  useEffect(() => {
    const unlock = () => {
      if (audioGraphRef.current?.connected) {
        window.removeEventListener("pointerdown", unlock);
        window.removeEventListener("keydown", unlock);
        return;
      }
      if (audioRef.current) ensureAudioGraph(audioRef.current);
    };
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("keydown", unlock, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [ensureAudioGraph]);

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
      ensureAudioGraph(audio);
      if (audio.readyState < 3) scheduleBuffering();
      void audio
        .play()
        .then(() => {
          if (playTokenRef.current !== token) return;
          audio.playbackRate = playbackRateRef.current;
          ensureAudioGraph(audio);
          setPlaying(!audio.paused && !audio.ended);
          setPlayBlocked(false);
        })
        .catch(() => {
          if (playTokenRef.current !== token) return;
          clearBuffering();
          setPlaying(false);
          setPlayBlocked(true);
        });
    },
    [clearBuffering, ensureAudioGraph, scheduleBuffering],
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

  // Smoothly update playhead progress at display refresh rate while playing.
  useEffect(() => {
    if (!playing || paused) return;
    let rafId = 0;
    const tick = () => {
      const audio = audioRef.current;
      if (audio) syncFromAudio(audio);
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [paused, playing, syncFromAudio]);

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
      const graph = audioGraphRef.current;
      audioGraphRef.current = null;
      if (graph) {
        void graph.context.close().catch(() => {});
      }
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
    },
    onDurationChange: (event) => {
      syncFromAudio(event.currentTarget);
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
      ensureAudioGraph(audio);
    },
    onPlaying: (event) => {
      clearBuffering();
      ensureAudioGraph(event.currentTarget);
      setPlaying(true);
      setPlayBlocked(false);
    },
    onPause: () => {
      clearBuffering();
      setPlaying(false);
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
