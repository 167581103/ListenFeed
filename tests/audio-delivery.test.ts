import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { audioPreloadMode, preferredAudioTrack } from "../lib/audio-preload";
import { alignedAudioExpiry } from "../worker/src/audio";
import { withCors } from "../worker/src/http";
import { resolveAudioEndpoint } from "../worker/src/private";

describe("audioPreloadMode", () => {
  it("preloads only the active slide and the next slide", () => {
    assert.equal(audioPreloadMode(0, 0), "auto");
    assert.equal(audioPreloadMode(1, 0), "auto");
    assert.equal(audioPreloadMode(2, 0), "none");
    assert.equal(audioPreloadMode(5, 0), "none");

    assert.equal(audioPreloadMode(1, 2), "none");
    assert.equal(audioPreloadMode(2, 2), "auto");
    assert.equal(audioPreloadMode(3, 2), "auto");
    assert.equal(audioPreloadMode(4, 2), "none");
  });

  it("falls back to preloading only index 0 when no slide is active yet", () => {
    assert.equal(audioPreloadMode(0, -1), "auto");
    assert.equal(audioPreloadMode(1, -1), "none");
  });
});

describe("preferredAudioTrack", () => {
  it("always selects MP3 over WebM to avoid iOS Safari WebM/Opus mid-stream silence", () => {
    assert.equal(
      preferredAudioTrack({
        webm: "https://cdn.example.com/cards/11/speech.webm",
        mp3: "https://cdn.example.com/cards/11/speech.mp3",
      }),
      "https://cdn.example.com/cards/11/speech.mp3",
    );
  });
});

describe("alignedAudioExpiry", () => {
  it("keeps signed URLs stable within the same hour bucket", () => {
    const a = alignedAudioExpiry(1_700_000_001);
    const b = alignedAudioExpiry(1_700_001_500);
    assert.equal(a, b);
    assert.ok(a - 1_700_000_001 >= 6 * 60 * 60);
    assert.ok(a - 1_700_000_001 <= 7 * 60 * 60);
  });
});

describe("resolveAudioEndpoint", () => {
  it("keeps the custom domain when the Worker is reached directly", () => {
    const url = new URL("https://api.listenfeed.online/private/feed/all/page-00000.json");
    const req = new Request(url, {
      headers: {
        Origin: "https://listenfeed.online",
        Referer: "https://listenfeed.online/",
      },
    });
    assert.equal(resolveAudioEndpoint(req, url), "https://api.listenfeed.online/private/audio");
  });

  it("rewrites to the Vercel proxy path when reached on workers.dev", () => {
    const url = new URL("https://listenfeed-api.example.workers.dev/private/feed/all/page-00000.json");
    const req = new Request(url, {
      headers: {
        Origin: "https://listenfeed.online",
      },
    });
    assert.equal(resolveAudioEndpoint(req, url), "https://listenfeed.online/api/private/audio");
  });
});

describe("withCors", () => {
  it("caches CORS preflights and exposes audio range headers", () => {
    const res = withCors(new Response("ok"), "https://listenfeed.online");
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), "https://listenfeed.online");
    assert.equal(res.headers.get("Access-Control-Max-Age"), "86400");
    assert.equal(
      res.headers.get("Access-Control-Expose-Headers"),
      "Content-Length, Content-Range, Accept-Ranges, ETag",
    );
  });
});
