"use client";

import { useEffect, useRef } from "react";
import { CapsuleSpringFollower, CapsuleSpringSolver } from "@apple-like-waves/canvas";
import { createSpectrumAnalyzer, type SpectrumAnalyzer } from "@apple-like-waves/core";

const SPECTRUM_BANDS = 36;
const CANVAS_HEIGHT_PX = 18;
const BASE_THICKNESS_PX = 2.5;
const BOTTOM_PADDING_PX = 1.5;
const PCM_BUFFER_SIZE = 2048;
const DEFAULT_SAMPLE_RATE = 48000;
const PAUSE_SETTLE_MS = 650;

const PLAYED_COLOR = "#000000";
const UNPLAYED_COLOR = "#dedede";

const ZERO_TARGETS = new Array<number>(SPECTRUM_BANDS).fill(0);

function compressRidgeTargets(raw: readonly number[], out: number[]): void {
  const len = Math.min(raw.length, out.length);
  for (let i = 0; i < len; i += 1) {
    const u = len <= 1 ? 0.5 : i / (len - 1);
    const edgeWindow = Math.pow(Math.sin(u * Math.PI), 0.35);
    const clamped = Math.min(1, Math.max(0, raw[i] ?? 0));
    out[i] = Math.min(1, Math.pow(clamped, 1.1) * 0.62 * edgeWindow);
  }
}

function drawContinuousRidge(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  positions: readonly number[],
  progress: number,
): void {
  ctx.clearRect(0, 0, width, height);
  const clampedProgress = Math.min(1, Math.max(0, progress));
  const splitX = width * clampedProgress;
  const n = positions.length;
  const baseY = height - BOTTOM_PADDING_PX;
  const maxRise = Math.max(BASE_THICKNESS_PX + 1, height - BOTTOM_PADDING_PX - 1.5);

  const pts: Array<{ x: number; y: number }> = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const x = n <= 1 ? 0 : (i / (n - 1)) * width;
    const norm = Math.min(1, Math.max(0, positions[i] ?? 0));
    const h = BASE_THICKNESS_PX + (maxRise - BASE_THICKNESS_PX) * norm;
    pts[i] = { x, y: baseY - h };
  }

  const drawPass = (color: string, clipX: number, clipW: number) => {
    if (clipW <= 0.25) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(clipX, 0, clipW, height);
    ctx.clip();

    ctx.beginPath();
    ctx.moveTo(0, baseY);
    ctx.lineTo(pts[0].x, pts[0].y);
    for (let i = 0; i < n - 1; i += 1) {
      const cx = (pts[i].x + pts[i + 1].x) * 0.5;
      const cy = (pts[i].y + pts[i + 1].y) * 0.5;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, cx, cy);
    }
    ctx.lineTo(pts[n - 1].x, pts[n - 1].y);
    ctx.lineTo(width, baseY);
    ctx.closePath();

    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  };

  drawPass(UNPLAYED_COLOR, splitX, width - splitX);
  drawPass(PLAYED_COLOR, 0, splitX);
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
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const cssSizeRef = useRef<{ width: number; height: number; dpr: number }>({
    width: 320,
    height: CANVAS_HEIGHT_PX,
    dpr: 1,
  });
  const playSolverRef = useRef<CapsuleSpringSolver | null>(null);
  const pauseSolverRef = useRef<CapsuleSpringSolver | null>(null);
  const followerRef = useRef<CapsuleSpringFollower | null>(null);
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

  const paintFrame = (positions: readonly number[]) => {
    const ctx = ctxRef.current;
    if (!ctx) return;
    const { width, height, dpr } = cssSizeRef.current;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawContinuousRidge(ctx, width, height, positions, progressRef.current);
    ctx.restore();
  };

  // Initialize Canvas, spring physics, and ResizeObserver once per mount.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctxRef.current = ctx;

    const playSolver = CapsuleSpringSolver.fromDuration(0.3, 0.86);
    const pauseSolver = CapsuleSpringSolver.fromDuration(0.45, 1.0);
    const follower = new CapsuleSpringFollower(SPECTRUM_BANDS, pauseSolver);
    playSolverRef.current = playSolver;
    pauseSolverRef.current = pauseSolver;
    followerRef.current = follower;

    const syncCanvasSize = (width: number) => {
      if (width <= 0) return;
      const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
      cssSizeRef.current = { width, height: CANVAS_HEIGHT_PX, dpr };
      const physW = Math.round(width * dpr);
      const physH = Math.round(CANVAS_HEIGHT_PX * dpr);
      if (canvas.width !== physW || canvas.height !== physH) {
        canvas.width = physW;
        canvas.height = physH;
      }
      if (!playingRef.current) {
        paintFrame(follower.positions);
      }
    };

    syncCanvasSize(canvas.clientWidth || 320);
    paintFrame(ZERO_TARGETS);

    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver((entries) => {
            const width = entries[0]?.contentRect.width ?? canvas.clientWidth;
            syncCanvasSize(width);
          })
        : null;
    observer?.observe(canvas);

    return () => {
      observer?.disconnect();
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      ctxRef.current = null;
      followerRef.current = null;
      analyzerRef.current = null;
    };
  }, []);

  // Re-paint static progress tint immediately when scrubbing or seeking while paused.
  useEffect(() => {
    const follower = followerRef.current;
    if (!follower || (active && playing)) return;
    if (rafRef.current === null) {
      paintFrame(follower.positions);
    }
  }, [active, playing, progress]);

  // Run 60fps spectrum loop while playing, then smoothly settle springs on pause and stop.
  useEffect(() => {
    const follower = followerRef.current;
    const playSolver = playSolverRef.current;
    const pauseSolver = pauseSolverRef.current;
    if (!follower || !playSolver || !pauseSolver) return;

    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (!active) {
      follower.reset(0);
      paintFrame(ZERO_TARGETS);
      return;
    }

    follower.solver = playing ? playSolver : pauseSolver;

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
          inputGain: 0.85,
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
          compressRidgeTargets(rawTargets, scaledTargetsRef.current);
          const positions = follower.step(scaledTargetsRef.current, dt);
          paintFrame(positions);
        } else {
          const positions = follower.step(ZERO_TARGETS, dt);
          paintFrame(positions);
        }
        rafRef.current = window.requestAnimationFrame(frame);
        return;
      }

      const positions = follower.step(ZERO_TARGETS, dt);
      paintFrame(positions);
      if (now < settleDeadline && !follower.isSettled(ZERO_TARGETS)) {
        rafRef.current = window.requestAnimationFrame(frame);
      } else {
        follower.reset(0);
        paintFrame(ZERO_TARGETS);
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
