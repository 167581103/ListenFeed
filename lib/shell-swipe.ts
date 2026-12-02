export type ShellPanel = "main" | "account" | "listening";
export type SwipeAxis = "none" | "x" | "y";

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
