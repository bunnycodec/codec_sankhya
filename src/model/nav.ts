import { MAX_COLS, MAX_ROWS, type Pos } from "./address";

export type Dir = "up" | "down" | "left" | "right";

const STEP: Record<Dir, [number, number]> = {
  up: [-1, 0],
  down: [1, 0],
  left: [0, -1],
  right: [0, 1],
};

export function step(p: Pos, dir: Dir, n = 1): Pos {
  const [dr, dc] = STEP[dir];
  return {
    r: Math.max(0, Math.min(MAX_ROWS - 1, p.r + dr * n)),
    c: Math.max(0, Math.min(MAX_COLS - 1, p.c + dc * n)),
  };
}

/**
 * ⌘+arrow (Excel's Ctrl+arrow): jump to the edge of the current data block,
 * or to the start of the next block, or to the sheet boundary.
 */
export function edgeJump(from: Pos, dir: Dir, filled: (r: number, c: number) => boolean): Pos {
  const inside = (p: Pos) => p.r >= 0 && p.r < MAX_ROWS && p.c >= 0 && p.c < MAX_COLS;
  const [dr, dc] = STEP[dir];
  const next = (p: Pos) => ({ r: p.r + dr, c: p.c + dc });
  let p = from;
  let n = next(p);
  if (!inside(n)) return p;

  if (filled(p.r, p.c) && filled(n.r, n.c)) {
    // Run to the last filled cell of this block.
    while (inside(n) && filled(n.r, n.c)) {
      p = n;
      n = next(p);
    }
    return p;
  }
  // Skip blanks to the next filled cell, or stop at the boundary.
  p = n;
  while (!filled(p.r, p.c)) {
    n = next(p);
    if (!inside(n)) return p;
    p = n;
  }
  return p;
}
