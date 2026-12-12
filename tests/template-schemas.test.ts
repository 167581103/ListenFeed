import assert from "node:assert/strict";
import test from "node:test";
import { validateTemplateData } from "../lib/template-schemas";

test("choice data requires a matching answer", () => {
  const result = validateTemplateData("choice", 1, {
    title: "Where?",
    options: [
      { id: "a", label: "Cafe" },
      { id: "b", label: "Station" },
    ],
    answerId: "nope",
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.ok(result.errors.some((error) => error.path === "data.answerId"));
});

test("read data normalizes missing terms", () => {
  const result = validateTemplateData("read", 1, {
    title: "News",
    blocks: [{ text: "今日のニュースです。", translation: "今天的新闻。" }],
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    const blocks = result.data.blocks as { terms: string[] }[];
    assert.deepEqual(blocks[0].terms, []);
  }
});
