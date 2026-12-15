import assert from "node:assert/strict";
import test from "node:test";
import { buildSnapshots, poolDescriptionFromRow, poolLabelFromRow, type PublishableItem } from "../lib/pool-snapshot";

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
  assert.equal(index.tags[0].mode, "recommended");
  assert.equal(index.all.count, 1);
});

test("pool index tags keep an explicit playback mode", () => {
  const targets = buildSnapshots({
    items: [item({ id: "ep-2", visibility: "public", ownerId: null, seq: 2, tagSlugs: ["show"] })],
    pools: [{ visibility: "public", ownerId: null, slug: "show", label: "Show", description: null, mode: "sequential" }],
    generatedAt: "2026-12-16T00:00:00.000Z",
  });
  const index = JSON.parse(targets[0].files.find((file) => file.key === "feed/public/index.json")!.body);
  assert.equal(index.tags[0].mode, "sequential");
  assert.equal(index.tags[0].slug, "show");
});

test("buildSnapshots preserves localized pool metadata and writes empty scope when ensureScopes is given", () => {
  const label = poolLabelFromRow({
    label: "Weekly Magazine",
    i18n: { label: { en: "Weekly Magazine", "zh-CN": "周刊杂志", ja: "週刊誌" } },
  });
  const description = poolDescriptionFromRow({
    description: "N5 dialogue",
    i18n: { description: { en: "N5 dialogue", "zh-CN": "N5 会话" } },
  });
  assert.deepEqual(label, { en: "Weekly Magazine", "zh-CN": "周刊杂志", ja: "週刊誌" });
  assert.deepEqual(description, { en: "N5 dialogue", "zh-CN": "N5 会话" });

  const targets = buildSnapshots({
    items: [],
    pools: [],
    ensureScopes: [{ visibility: "private", ownerId: "user-2" }],
    generatedAt: "2026-12-14T00:00:00.000Z",
  });
  assert.equal(targets.length, 1);
  const indexFile = targets[0].files.find((file) => file.key === "users/user-2/feed/index.json");
  assert.ok(indexFile);
  const index = JSON.parse(indexFile.body);
  assert.deepEqual(index.tags, []);
  assert.equal(index.all.count, 0);
});
