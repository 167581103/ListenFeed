import assert from "node:assert/strict";
import test from "node:test";
import { parseToolCall } from "../lib/mcp-contract";

const sha = "ab".repeat(32);

test("audio upload rejects a body over 25 MB", () => {
  const parsed = parseToolCall("create_audio_upload", {
    visibility: "private",
    sha256: sha,
    mimeType: "audio/mpeg",
    byteSize: 26 * 1024 * 1024,
    durationMs: 1000,
    format: "mp3",
  });
  assert.equal(parsed.ok, false);
  if (!parsed.ok) assert.equal(parsed.error.code, "PAYLOAD_TOO_LARGE");
});

test("upsert rejects unknown tags' missing template fields", () => {
  const parsed = parseToolCall("upsert_card", {
    externalId: "news-1",
    visibility: "private",
    tags: ["daily-jp-news"],
    templateId: "read",
    templateVersion: 1,
    audioAssetId: "11111111-1111-1111-1111-111111111111",
    data: { title: "新闻" },
    autoPublish: true,
  });
  assert.equal(parsed.ok, false);
  if (!parsed.ok) assert.equal(parsed.error.code, "INVALID_TEMPLATE_DATA");
});

test("a valid read card keeps autoPublish on by default", () => {
  const parsed = parseToolCall("upsert_card", {
    externalId: "news-1",
    visibility: "private",
    tags: ["daily-jp-news"],
    templateId: "read",
    templateVersion: 1,
    audioAssetId: "11111111-1111-1111-1111-111111111111",
    data: { title: "新闻", blocks: [{ text: "今日のニュースです。" }] },
  });
  assert.equal(parsed.ok, true);
  if (parsed.ok && parsed.tool.name === "upsert_card") assert.equal(parsed.tool.autoPublish, true);
});
