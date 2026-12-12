import assert from "node:assert/strict";
import test from "node:test";
import { swipeTarget } from "../lib/shell-swipe";

test("left swipe opens the account page from the main card", () => {
  assert.equal(swipeTarget(80, "x", "main"), "account");
});

test("right swipe opens sentence listening from the main card", () => {
  assert.equal(swipeTarget(-80, "x", "main"), "listening");
});

test("the opposite swipe closes the open page", () => {
  assert.equal(swipeTarget(-80, "x", "account"), "close");
  assert.equal(swipeTarget(80, "x", "listening"), "close");
});

test("a vertical gesture does not open either page", () => {
  assert.equal(swipeTarget(-120, "y", "main"), "none");
  assert.equal(swipeTarget(120, "none", "main"), "none");
});
