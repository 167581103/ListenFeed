const MAX_DECODE_BYTES = 25 * 1024 * 1024;
const DECODE_SAMPLE_RATE = 22050;

export type DecodedPcm = {
  samples: Float32Array;
  sampleRate: number;
};

/**
 * Collapses one or more audio channels into a single mono Float32Array.
 * Returns the original buffer when already mono to avoid extra allocation.
 */
export function mixToMono(channels: readonly Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  if (channels.length === 1) return channels[0];
  const length = channels[0].length;
  const out = new Float32Array(length);
  const scale = 1 / channels.length;
  for (let c = 0; c < channels.length; c += 1) {
    const channel = channels[c];
    const limit = Math.min(length, channel.length);
    for (let i = 0; i < limit; i += 1) {
      out[i] += channel[i] * scale;
    }
  }
  return out;
}

/**
 * Copies the trailing PCM window ending at `currentTimeSec` into `target`,
 * matching AnalyserNode.getFloatTimeDomainData semantics without routing
 * HTMLAudioElement output through a hardware AudioContext.
 */
export function slicePcmWindow(
  samples: Float32Array,
  sampleRate: number,
  currentTimeSec: number,
  target: Float32Array,
): number | null {
  if (
    samples.length === 0 ||
    target.length === 0 ||
    !Number.isFinite(sampleRate) ||
    sampleRate <= 0 ||
    !Number.isFinite(currentTimeSec) ||
    currentTimeSec < 0
  ) {
    return null;
  }

  const endIndex = Math.floor(currentTimeSec * sampleRate);
  const startIndex = endIndex - target.length;

  if (endIndex <= 0 || startIndex >= samples.length) {
    target.fill(0);
    return sampleRate;
  }

  const copyStart = Math.max(0, startIndex);
  const copyEnd = Math.min(samples.length, endIndex);
  const leadingZeros = copyStart - startIndex;

  if (leadingZeros > 0) {
    target.fill(0, 0, leadingZeros);
  }
  if (copyEnd > copyStart) {
    target.set(samples.subarray(copyStart, copyEnd), leadingZeros);
  }
  const written = leadingZeros + Math.max(0, copyEnd - copyStart);
  if (written < target.length) {
    target.fill(0, written);
  }

  return sampleRate;
}

function decodeArrayBuffer(buffer: ArrayBuffer): Promise<AudioBuffer | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  const OfflineCtor =
    window.OfflineAudioContext ??
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;

  if (OfflineCtor) {
    try {
      const offline = new OfflineCtor(1, 1, DECODE_SAMPLE_RATE);
      return new Promise<AudioBuffer | null>((resolve) => {
        const result = offline.decodeAudioData(
          buffer,
          (decoded) => resolve(decoded),
          () => resolve(null),
        );
        if (result && typeof result.then === "function") {
          result.then(resolve, () => resolve(null));
        }
      });
    } catch {
      return Promise.resolve(null);
    }
  }
  return Promise.resolve(null);
}

/**
 * Fetches and decodes an audio URL offline into mono PCM for visualization.
 * Uses OfflineAudioContext so the OS hardware audio session and native
 * background <audio> playback are never touched or interrupted.
 */
export async function decodeAudioUrlToPcm(
  url: string,
  signal?: AbortSignal,
): Promise<DecodedPcm | null> {
  try {
    const response = await fetch(url, { mode: "cors", cache: "default", signal });
    if (!response.ok || signal?.aborted) return null;
    const contentLength = Number(response.headers.get("content-length") ?? "0");
    if (contentLength > MAX_DECODE_BYTES) return null;

    const raw = await response.arrayBuffer();
    if (signal?.aborted || raw.byteLength === 0 || raw.byteLength > MAX_DECODE_BYTES) {
      return null;
    }

    const decoded = await decodeArrayBuffer(raw);
    if (!decoded || signal?.aborted || decoded.numberOfChannels <= 0) return null;

    const channels: Float32Array[] = [];
    for (let i = 0; i < decoded.numberOfChannels; i += 1) {
      channels.push(decoded.getChannelData(i));
    }
    return {
      samples: mixToMono(channels),
      sampleRate: decoded.sampleRate,
    };
  } catch {
    return null;
  }
}
