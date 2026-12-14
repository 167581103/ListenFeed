"use client";

import { useEffect, useRef } from "react";
import { AlwaveCanvasRenderer } from "@apple-like-waves/canvas";
import { createSpectrumAnalyzer, type SpectrumAnalyzer } from "@apple-like-waves/core";

const SPECTRUM_BANDS = 36;
const CANVAS_HEIGHT_PX = 18;
const PCM_BUFFER_SIZE = 2048;
const DEFAULT_SAMPLE_RATE = 48000;
const PAUSE_SETTLE_MS = 650;

const PLAYED_COLOR = "#000000";
const UNPLAYED_COLOR = "#dedede";

const ZERO_TARGETS = new Array<number>(SPECTRUM_BANDS).fill(0);

function compressForProgressBar(raw: readonly number[], out: number[]): void {
  const len = Math.min(raw.length, out.length);
  for (let i = 0; i < len; i += 1) {
    const clamped = Math.min(1, Math.max(0, raw[i] ?? 0));
    out[i] = Math.min(1, Math.pow(clamped, 1.12) * 0.58);
  }
}

function layoutForWidth(width: number): { capsuleWidth: number; capsuleSpacing: number } {
  const safeWidth = Math.max(120, width);
  const capsuleWidth = Math.min(4, Math.max(3, safeWidth / 100));
  const capsuleSpacing = Math.max(2, (safeWidth - SPECTRUM_BANDS * capsuleWidth) / (SPECTRUM_BANDS - 1));
  return { capsuleWidth, capsuleSpacing };
}

export function SpectrumScrubber({
  progress,
  playing,
  active,
  readSamples,
}: {
  progress: number;
  playing: boolean;
  active: boolean;
  readSamples: (target: Float32Array) => number | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<AlwaveCanvasRenderer | null>(null);
  const analyzerRef = useRef<SpectrumAnalyzer | null>(null);
  const sampleRateRef = useRef<number>(DEFAULT_SAMPLE_RATE);
  const pcmBufferRef = useRef<Float32Array | null>(null);
  const scaledTargetsRef = useRef<number[]>(new Array<number>(SPECTRUM_BANDS).fill(0));
  const progressRef = useRef(progress);
  const playingRef = useRef(playing);
  const readSamplesRef = useRef(readSamples);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    progressRef.current = progress;
    playingRef.current = playing;
    readSamplesRef.current = readSamples;
  }, [playing, progress, readSamples]);

  // Initialize Canvas renderer + ResizeObserver once per mount.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const initialWidth = canvas.clientWidth || 320;
    const { capsuleWidth, capsuleSpacing } = layoutForWidth(initialWidth);

    const renderer = new AlwaveCanvasRenderer(canvas, {
      bandCount: SPECTRUM_BANDS,
      capsuleWidth,
      capsuleSpacing,
      widthExpansion: 0.05,
      maxHeightRatio: 0.9,
      springDuration: 0.3,
      springDamping: 0.86,
      pauseDuration: 0.45,
      pauseDamping: 1.0,
      color: (index, count) => {
        const ratio = progressRef.current;
        if (ratio <= 0) return UNPLAYED_COLOR;
        if (ratio >= 1) return PLAYED_COLOR;
        return (index + 0.5) / count <= ratio ? PLAYED_COLOR : UNPLAYED_COLOR;
      },
    });

    renderer.resize(initialWidth, CANVAS_HEIGHT_PX);
    renderer.render(ZERO_TARGETS, 1 / 60, false);
    rendererRef.current = renderer;

    const applyResize = (width: number) => {
      if (width <= 0) return;
      const layout = layoutForWidth(width);
      renderer.capsuleWidth = layout.capsuleWidth;
      renderer.capsuleSpacing = layout.capsuleSpacing;
      renderer.resize(width, CANVAS_HEIGHT_PX);
      if (!playingRef.current) {
        renderer.render(ZERO_TARGETS, 0, false);
      }
    };

    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver((entries) => {
            const width = entries[0]?.contentRect.width ?? canvas.clientWidth;
            applyResize(width);
          })
        : null;
    observer?.observe(canvas);

    return () => {
      observer?.disconnect();
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      rendererRef.current = null;
      analyzerRef.current = null;
    };
  }, []);

  // Re-paint static progress tint immediately when scrubbing or seeking while paused.
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer || (active && playing)) return;
    if (rafRef.current === null) {
      renderer.render(ZERO_TARGETS, 0, false);
    }
  }, [active, playing, progress]);

  // Run 60fps spectrum loop while playing, then smoothly settle springs on pause and stop.
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;

    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (!active) {
      renderer.reset();
      renderer.render(ZERO_TARGETS, 0, false);
      return;
    }

    if (!pcmBufferRef.current) {
      pcmBufferRef.current = new Float32Array(PCM_BUFFER_SIZE);
    }

    const ensureAnalyzer = (sampleRate: number): SpectrumAnalyzer => {
      if (!analyzerRef.current || Math.abs(sampleRateRef.current - sampleRate) > 1) {
        sampleRateRef.current = sampleRate;
        analyzerRef.current = createSpectrumAnalyzer({
          bandCount: SPECTRUM_BANDS,
          sampleRate,
          reactivity: 0.65,
          inputGain: 0.82,
        });
      }
      return analyzerRef.current;
    };

    let lastTime = performance.now();
    const settleDeadline = playing ? Number.POSITIVE_INFINITY : lastTime + PAUSE_SETTLE_MS;

    const frame = (now: number) => {
      const dt = Math.min(1 / 30, Math.max(1 / 240, (now - lastTime) / 1000));
      lastTime = now;

      if (playing) {
        const pcm = pcmBufferRef.current!;
        const sampleRate = readSamplesRef.current(pcm);
        if (sampleRate !== null) {
          const analyzer = ensureAnalyzer(sampleRate);
          analyzer.pushSamples(pcm);
          const rawTargets = analyzer.step(dt);
          compressForProgressBar(rawTargets, scaledTargetsRef.current);
          renderer.render(scaledTargetsRef.current, dt, true);
        } else {
          renderer.render(ZERO_TARGETS, dt, false);
        }
        rafRef.current = window.requestAnimationFrame(frame);
        return;
      }

      renderer.render(ZERO_TARGETS, dt, false);
      if (now < settleDeadline) {
        rafRef.current = window.requestAnimationFrame(frame);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = window.requestAnimationFrame(frame);
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [active, playing]);

  return (
    <canvas
      ref={canvasRef}
      className="spectrum-canvas"
      aria-hidden="true"
    />
  );
}
