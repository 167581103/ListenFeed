import assert from "node:assert/strict";
import test from "node:test";
import {
  hasActiveTextSelection,
  shouldIgnoreSwipeGesture,
  shouldLockVerticalScroll,
  swipeTarget,
} from "../lib/shell-swipe";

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

test("hasActiveTextSelection detects non-collapsed document and input selections", () => {
  assert.equal(hasActiveTextSelection(null), false);
  assert.equal(
    hasActiveTextSelection({ getSelection: () => ({ isCollapsed: true, toString: () => "" }) }),
    false,
  );
  assert.equal(
    hasActiveTextSelection({ getSelection: () => ({ isCollapsed: false, toString: () => "戸隠神社" }) }),
    true,
  );
  assert.equal(
    hasActiveTextSelection({
      getSelection: () => ({ isCollapsed: true, toString: () => "" }),
      activeElement: { selectionStart: 2, selectionEnd: 6 },
    }),
    true,
  );
});

test("text selection or word lookup locks vertical scroll and suppresses horizontal swipe", () => {
  assert.equal(shouldIgnoreSwipeGesture(false, false), false);
  assert.equal(shouldIgnoreSwipeGesture(true, false), true);
  assert.equal(shouldIgnoreSwipeGesture(false, true), true);

  assert.equal(shouldLockVerticalScroll("main", false, false), false);
  assert.equal(shouldLockVerticalScroll("main", true, false), true);
  assert.equal(shouldLockVerticalScroll("main", false, true), true);
  assert.equal(shouldLockVerticalScroll("listening", false, false), true);
});
