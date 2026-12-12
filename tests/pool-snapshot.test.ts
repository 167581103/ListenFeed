import assert from "node:assert/strict";
import test from "node:test";
import { buildSnapshots, type PublishableItem } from "../lib/pool-snapshot";

function item(partial: Partial<PublishableItem> & Pick<PublishableItem, "id" | "visibility" | "ownerId">): PublishableItem {
  return {
    seq: 1,
    version: 1,
    question: partial.id,
    options: [],
    answerId: "",
    transcript: [],
    durationMs: 1000,
    audio: { mp3: "/audio/abc/speech.mp3" },
    tagSlugs: [],
    ...partial,
  };
}

test("public items keep the legacy feed and do not include the owner", () => {
  const targets = buildSnapshots({
    items: [item({ id: "cafe", visibility: "public", ownerId: null, seq: 4 })],
    pools: [],
    generatedAt: "2026-12-12T00:00:00.000Z",
  });
  assert.deepEqual(targets.map((target) => target.bucket), ["media"]);
  const keys = targets[0].files.map((file) => file.key);
  assert.ok(keys.includes("feed/latest.json"));
  assert.ok(keys.includes("feed/public/all/latest.json"));
  assert.ok(keys.includes("feed/public/index.json"));
  const page = targets[0].files.find((file) => file.key === "feed/public/all/page-00000.json");
  assert.ok(page);
  assert.equal(page.body.includes("ownerId"), false);
  assert.equal(JSON.parse(page.body).items[0].id, "cafe");
});

test("a private pool never writes the public feed", () => {
  const targets = buildSnapshots({
    items: [item({ id: "note", visibility: "private", ownerId: "user-1", seq: 2, tagSlugs: ["daily"] })],
    pools: [{ visibility: "private", ownerId: "user-1", slug: "daily", label: "每日", description: null }],
    generatedAt: "2026-12-12T00:00:00.000Z",
  });
  assert.deepEqual(targets.map((target) => target.bucket), ["private"]);
  const keys = targets[0].files.map((file) => file.key);
  assert.equal(keys.some((key) => key.startsWith("feed/")), false);
  assert.ok(keys.includes("users/user-1/feed/tags/daily/latest.json"));
  assert.ok(keys.includes("users/user-1/feed/index.json"));
  const index = JSON.parse(targets[0].files.find((file) => file.key.endsWith("index.json"))!.body);
  assert.equal(index.tags[0].slug, "daily");
  assert.equal(index.tags[0].count, 1);
  assert.equal(index.all.count, 1);
});
