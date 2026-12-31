"use client";

import { useSyncExternalStore } from "react";

/** Where this person keeps the robot, and the side they tucked it into. Kept on the device: a phone and a computer differ. */
const SPOT = "robot-spot", TUCKED = "robot-tucked", HIDDEN = "robot-hidden", CHANGED = "robot-spot-changed";
/** How far across and down the open space it sits, 0 to 1, so it stays on screen when the window changes size. */
export type Spot = { x: number; y: number };
/** Put away into an edge, with a stripe left showing. `at` is how far along that edge, on the same 0 to 1 scale. */
export type Tuck = { side: "left" | "right" | "top" | "bottom"; at: number };

/** For browsers that refuse to save: it still moves and hides until the page is reloaded. */
const memory = new Map<string, string>();
function read(key: string): string {
  try { return localStorage.getItem(key) ?? memory.get(key) ?? ""; } catch { return memory.get(key) ?? ""; }
}
function write(key: string, value: string) {
  memory.set(key, value);
  try { localStorage.setItem(key, value); } catch { /* private mode */ }
  window.dispatchEvent(new Event(CHANGED));
}
function subscribe(changed: () => void) {
  window.addEventListener(CHANGED, changed);
  window.addEventListener("storage", changed);
  return () => { window.removeEventListener(CHANGED, changed); window.removeEventListener("storage", changed); };
}

export const saveSpot = (s: Spot) => write(SPOT, `${s.x.toFixed(4)},${s.y.toFixed(4)}`);
export function saveTuck(t: Tuck | null) {
  // Hidden the first way (12/31, brought back from the + menu): that is a tuck now.
  if (read(HIDDEN)) write(HIDDEN, "");
  write(TUCKED, t ? `${t.side},${t.at.toFixed(4)}` : "");
}
export function useRobotTuck(): Tuck | null {
  const saved = useSyncExternalStore(subscribe, () => read(TUCKED) || (read(HIDDEN) === "1" ? "right,0.7" : ""), () => "");
  const m = saved.match(/^(left|right|top|bottom),(0(?:\.\d+)?|1(?:\.0+)?)$/);
  return m ? { side: m[1] as Tuck["side"], at: Number(m[2]) } : null;
}
export function useRobotSpot(): Spot | null {
  const saved = useSyncExternalStore(subscribe, () => read(SPOT), () => "");
  const [x, y] = saved.split(",").map(Number);
  return saved && x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
}
