export type ShellPanel = "main" | "account" | "listening";
export type SwipeAxis = "none" | "x" | "y";

type SelectionLike = {
  isCollapsed: boolean;
  toString(): string;
};

type TextInputLike = {
  selectionStart?: number | null;
  selectionEnd?: number | null;
};

export type SelectionDocumentLike = {
  getSelection?: () => SelectionLike | null;
  activeElement?: unknown;
};

/**
 * 左滑：手指从左向右（dx > 0），打开个人账号。
 * 右滑：手指从右向左（dx < 0），打开精听页。
 * 已经在某一侧时，反向滑动回到主卡片。
 */
export function swipeTarget(
  dx: number,
  axis: SwipeAxis,
  panel: ShellPanel,
  distance = 48,
): "account" | "listening" | "close" | "none" {
  if (axis !== "x" || Math.abs(dx) < distance) return "none";
  if (dx > 0) {
    if (panel === "listening") return "close";
    if (panel === "main") return "account";
    return "none";
  }
  if (panel === "account") return "close";
  if (panel === "main") return "listening";
  return "none";
}

export function hasActiveTextSelection(doc?: SelectionDocumentLike | null): boolean {
  const target = doc === undefined ? (typeof document !== "undefined" ? document : null) : doc;
  if (!target) return false;
  const selection = target.getSelection?.();
  if (selection && !selection.isCollapsed && selection.toString().length > 0) {
    return true;
  }
  const active = target.activeElement as TextInputLike | null | undefined;
  if (
    active &&
    typeof active.selectionStart === "number" &&
    typeof active.selectionEnd === "number" &&
    active.selectionEnd > active.selectionStart
  ) {
    return true;
  }
  return false;
}

export function shouldIgnoreSwipeGesture(
  textSelected: boolean,
  wordLookupOpen: boolean,
  drawerOpen = false,
): boolean {
  return textSelected || wordLookupOpen || drawerOpen;
}

export function shouldLockVerticalScroll(
  panel: ShellPanel,
  textSelected: boolean,
  wordLookupOpen: boolean,
  drawerOpen = false,
): boolean {
  return panel !== "main" || textSelected || wordLookupOpen || drawerOpen;
}

const INTERACTIVE_POINTER_SELECTOR = "button, input, textarea, select, a, label";

export function isInteractivePointerTarget(target: EventTarget | null): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  return Boolean(target.closest(INTERACTIVE_POINTER_SELECTOR));
}
