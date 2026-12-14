"use client";

import { useCallback, useEffect, useRef, useState, type AudioHTMLAttributes, type RefObject } from "react";

const SEGMENT_TOLERANCE_SEC = 0.03;
const BUFFER_DELAY_MS = 150;

export type FeedAudioController = {
  progress: number;
  playing: boolean;
  buffering: boolean;
  playBlocked: boolean;
  pausedAtSegmentEnd: boolean;
  playFull: () => void;
  playSegment: (startMs: number, endMs: number) => void;
  pause: () => void;
  resume: (options?: { clearSegment?: boolean }) => void;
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
  const loadedUrlRef = useRef<string | null>(null);
  const activeKeyRef = useRef<string | null>(null);
  const segmentEndRef = useRef<number | null>(null);
  const pendingSeekRef = useRef<number | null>(null);
  const pausedAtSegmentEndRef = useRef(false);
  const userPausedRef = useRef(false);
  const playTokenRef = useRef(0);
  const bufferTimerRef = useRef<number | null>(null);
  const warmedUrlsRef = useRef<Set<string>>(new Set());

  const [progress, setProgress] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [playBlocked, setPlayBlocked] = useState(false);
  const [pausedAtSegmentEnd, setPausedAtSegmentEnd] = useState(false);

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

  const startPlayback = useCallback(
    (audio: HTMLAudioElement) => {
      const token = ++playTokenRef.current;
      userPausedRef.current = false;
      pausedAtSegmentEndRef.current = false;
      setPausedAtSegmentEnd(false);
      if (audio.readyState < 3) scheduleBuffering();
      void audio
        .play()
        .then(() => {
          if (playTokenRef.current !== token) return;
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
    [clearBuffering, scheduleBuffering],
  );

  const ensureLoaded = useCallback((audio: HTMLAudioElement, url: string) => {
    if (loadedUrlRef.current === url) return;
    audio.pause();
    audio.src = url;
    audio.load();
    loadedUrlRef.current = url;
  }, []);

  const playFull = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !activeUrl) return;
    segmentEndRef.current = null;
    pendingSeekRef.current = null;
    ensureLoaded(audio, activeUrl);
    if (audio.readyState >= 1) audio.currentTime = 0;
    setProgress(0);
    startPlayback(audio);
  }, [activeUrl, ensureLoaded, startPlayback]);

  const playSegment = useCallback(
    (startMs: number, endMs: number) => {
      const audio = audioRef.current;
      if (!audio || !activeUrl) return;
      ensureLoaded(audio, activeUrl);
      segmentEndRef.current = endMs / 1000;
      const startSec = startMs / 1000;
      if (audio.readyState >= 1) {
        pendingSeekRef.current = null;
        audio.currentTime = startSec;
      } else {
        pendingSeekRef.current = startSec;
      }
      startPlayback(audio);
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
        setProgress(0);
      }
      startPlayback(audio);
    },
    [activeUrl, ensureLoaded, startPlayback],
  );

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
    const frame = window.requestAnimationFrame(() => {
      setProgress(audio.duration ? audio.currentTime / audio.duration : 0);
      setPlaying(!audio.paused && !audio.ended);
      setBuffering(false);
      setPausedAtSegmentEnd(false);
    });
    if (loadedUrlRef.current === activeUrl) {
      if (audio.readyState >= 1) audio.currentTime = 0;
    } else {
      ensureLoaded(audio, activeUrl);
    }
    if (!paused) startPlayback(audio);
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

  // Warm the next slide's MP3 into the browser HTTP cache without mounting a second <audio>.
  useEffect(() => {
    if (!nextUrl || warmedUrlsRef.current.has(nextUrl)) return;
    warmedUrlsRef.current.add(nextUrl);
    void fetch(nextUrl, { mode: "no-cors", cache: "default" }).catch(() => {
      warmedUrlsRef.current.delete(nextUrl);
    });
  }, [nextUrl]);

  useEffect(() => {
    const audio = audioRef.current;
    return () => {
      cancelBufferTimer();
      audio?.pause();
    };
  }, [cancelBufferTimer]);

  const audioProps: AudioHTMLAttributes<HTMLAudioElement> = {
    preload: "auto",
    onLoadedMetadata: (event) => {
      const audio = event.currentTarget;
      if (pendingSeekRef.current !== null) {
        audio.currentTime = pendingSeekRef.current;
        pendingSeekRef.current = null;
      }
    },
    onWaiting: () => {
      if (!paused) scheduleBuffering();
    },
    onStalled: () => {
      if (!paused) scheduleBuffering();
    },
    onCanPlay: clearBuffering,
    onPlaying: () => {
      clearBuffering();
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
      const audio = event.currentTarget;
      if (audio.duration) setProgress(audio.currentTime / audio.duration);
      const end = segmentEndRef.current;
      if (end != null && audio.currentTime >= end - SEGMENT_TOLERANCE_SEC) {
        pausedAtSegmentEndRef.current = true;
        setPausedAtSegmentEnd(true);
        audio.pause();
      }
    },
    onEnded: () => {
      clearBuffering();
      setPlaying(false);
      setProgress(1);
    },
  };

  return {
    audioRef,
    audioProps,
    controller: {
      progress,
      playing: playing && !paused,
      buffering: buffering && !paused,
      playBlocked: playBlocked && !paused,
      pausedAtSegmentEnd,
      playFull,
      playSegment,
      pause,
      resume,
    },
  };
}
