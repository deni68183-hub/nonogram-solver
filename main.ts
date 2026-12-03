// DMmedia's nonogram solver for make.fun's nonogram-solver-01.
//
// Method (pbnsolve-style, written from scratch):
//   1. Exact line solving: for one row or column, a forward/backward dynamic program over the clue's
//      blocks finds every cell that has the same value in all arrangements consistent with the line's
//      current state (and detects when no arrangement fits: a contradiction).
//   2. Propagation: line solving applied to a work queue of dirty rows/columns until a fixed point.
//   3. Probing at every search node: each unknown cell is tried both ways on a copy; a value whose
//      trial contradicts is ruled out, and cells both trials settle the same way are kept. On these
//      loose random puzzles line solving alone settles almost nothing, but probing cascades once the
//      grid tightens — and its trial statistics (how much each trial settles) drive the branching:
//   4. Depth-first search branches on the cell whose two trials settle the most (the most
//      informative unknown), trying first the value whose trial settled more.
//
// Everything is deterministic: no clock, no randomness, fixed iteration orders, and every budget is
// a count of line solves, never a time. Whatever happens, every instance gets a well-formed
// solution.txt: a solved grid when one is found, otherwise the most-settled consistent grid seen
// during the search with its unknown cells written empty.
//
// Run: node main.ts with MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR (defaults /input and /output);
// each <input>/<id>/puzzle.txt is answered at <output>/<id>/solution.txt.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------------------
// Puzzle

interface Puzzle {
  width: number;
  height: number;
  rows: number[][]; // row clues, top to bottom
  cols: number[][]; // column clues, left to right
}

/** Parse puzzle.txt: "W H", then H row-clue lines, then W column-clue lines. "0" or a blank line is an empty clue. */
function readPuzzle(text: string): Puzzle {
  const lines = text.split('\n');
  const head = (lines[0] ?? '').trim().split(/\s+/).map(Number);
  const width = head[0] ?? 0;
  const height = head[1] ?? 0;
  const clue = (l: string | undefined): number[] => {
    const t = (l ?? '').trim();
    if (t === '' || t === '0') return [];
    return t.split(/\s+/).map(Number).filter((v) => Number.isFinite(v) && v > 0);
  };
  const rows: number[][] = [];
  const cols: number[][] = [];
  for (let y = 0; y < height; y++) rows.push(clue(lines[1 + y]));
  for (let x = 0; x < width; x++) cols.push(clue(lines[1 + height + x]));
  return { width, height, rows, cols };
}

// ---------------------------------------------------------------------------
// Line solving

/** Reusable scratch for the line DP, sized once per puzzle. */
class Scratch {
  fwd: Uint8Array;
  bwd: Uint8Array;
  emptyBefore: Int32Array;
  filledBefore: Int32Array;
  fillMark: Int32Array;
  canEmpty: Uint8Array;
  line: Int8Array;
  out: Int8Array;
  constructor(maxN: number, maxK: number) {
    const w = maxN + 2;
    this.fwd = new Uint8Array((maxK + 1) * w);
    this.bwd = new Uint8Array((maxK + 1) * w);
    this.emptyBefore = new Int32Array(maxN + 1);
    this.filledBefore = new Int32Array(maxN + 1);
    this.fillMark = new Int32Array(maxN + 1);
    this.canEmpty = new Uint8Array(maxN);
    this.line = new Int8Array(maxN);
    this.out = new Int8Array(maxN);
  }
}

/**
 * Solve one line exactly. `line` holds n cells (UNKNOWN/FILLED/EMPTY), `clue` the block lengths.
 * Writes into `out` each cell's forced value (UNKNOWN when both values occur in some arrangement).
 * Returns false when no arrangement fits the line (a contradiction), including when a known cell's
 * value occurs in no arrangement.
 */
function solveLine(line: Int8Array, n: number, clue: number[], out: Int8Array, sc: Scratch): boolean {
  const k = clue.length;
  const eb = sc.emptyBefore;
  const fb = sc.filledBefore;
  eb[0] = 0;
  fb[0] = 0;
  for (let i = 0; i < n; i++) {
    eb[i + 1] = eb[i] + (line[i] === EMPTY ? 1 : 0);
    fb[i + 1] = fb[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a: number, b: number) => eb[b] - eb[a] === 0;
  const noFilled = (a: number, b: number) => fb[b] - fb[a] === 0;
  const W = n + 2;
  const fwd = sc.fwd;
  const bwd = sc.bwd;
  // The scratch arrays are reused across calls with different n and k, and two DP cells are read
  // but never written by the recurrences below: fwd[j*W] for j >= 1 ("j blocks fit in zero cells")
  // and bwd[j*W + n] for j < k ("blocks j..k-1 fit in zero cells"). Both are false; zero them
  // explicitly so no stale value from an earlier call leaks in.
  for (let j = 1; j <= k; j++) fwd[j * W] = 0;
  for (let j = 0; j < k; j++) bwd[j * W + n] = 0;
  // fwd[j*W + i]: blocks 0..j-1 (j a count) fit in cells [0, i).
  for (let i = 0; i <= n; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1]!;
    const base = j * W;
    const prev = (j - 1) * W;
    for (let i = 1; i <= n; i++) {
      let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
      if (!ok) {
        const s = i - len;
        if (s >= 0 && noEmpty(s, i)) {
          ok = j === 1 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
        }
      }
      fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W + n] !== 1) return false;
  // bwd[j*W + i]: blocks j..k-1 (j an index) fit in cells [i, n).
  const kBase = k * W;
  for (let i = 0; i <= n; i++) bwd[kBase + i] = noFilled(i, n) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j]!;
    const base = j * W;
    const next = (j + 1) * W;
    for (let i = n - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
      if (!ok) {
        const e = i + len;
        if (e <= n && noEmpty(i, e)) {
          ok = j === k - 1 ? bwd[kBase + e] === 1 : e < n && line[e] !== FILLED && bwd[next + e + 1] === 1;
        }
      }
      bwd[base + i] = ok ? 1 : 0;
    }
  }
  // canEmpty[c]: some split point j (a count) leaves cell c empty, blocks 0..j-1 left of it, j..k-1 right.
  const canEmpty = sc.canEmpty;
  for (let c = 0; c < n; c++) {
    canEmpty[c] = 0;
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W + c] === 1 && bwd[j * W + c + 1] === 1) {
        canEmpty[c] = 1;
        break;
      }
    }
  }
  // fillMark: difference array of feasible block placements; a running sum > 0 at c means some
  // feasible placement covers c. For block j (an index), the blocks before it are j in count (DP
  // row j) ending at or before the separator cell s-1; the blocks after it start at row j+1.
  const fillMark = sc.fillMark;
  for (let i = 0; i <= n; i++) fillMark[i] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j]!;
    const next = (j + 1) * W;
    for (let s = 0; s + len <= n; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[j * W + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? bwd[kBase + e] === 1 : e < n && line[e] !== FILLED && bwd[next + e + 1] === 1;
      if (!right) continue;
      fillMark[s]!++;
      fillMark[e]!--;
    }
  }
  let run = 0;
  for (let c = 0; c < n; c++) {
    run += fillMark[c]!;
    const f = run > 0;
    const e = canEmpty[c] === 1;
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
    if (line[c] !== UNKNOWN && out[c] !== line[c]) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Solver

type Status = 'solved' | 'stuck' | 'contradiction';

class Solver {
  p: Puzzle;
  sc: Scratch;
  work = 0; // line solves spent on this puzzle (the only budget currency)
  aborted = false; // set when a work budget runs out mid-search
  best: Int8Array | null = null; // most-settled consistent grid seen (fallback answer)
  bestUnknown = Infinity;
  statA: Int32Array; // per-cell: cells the FILLED trial settled at the last probe (branching stats)
  statB: Int32Array; // per-cell: cells the EMPTY trial settled at the last probe

  constructor(p: Puzzle) {
    this.p = p;
    let maxK = 1;
    for (const c of p.rows) maxK = Math.max(maxK, c.length);
    for (const c of p.cols) maxK = Math.max(maxK, c.length);
    this.sc = new Scratch(Math.max(p.width, p.height), maxK);
    this.statA = new Int32Array(p.width * p.height);
    this.statB = new Int32Array(p.width * p.height);
  }

  noteBest(grid: Int8Array): void {
    let u = 0;
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) u++;
    if (u < this.bestUnknown) {
      this.bestUnknown = u;
      this.best = grid.slice();
    }
  }

  /**
   * Propagate line solving on `grid` (changed in place) starting from the seeded dirty lines.
   * Line ids: rows 0..H-1, columns H..H+W-1. Deterministic stack order. A line whose cells are
   * all known is solved too when it is dirtied, so a clue broken by a perpendicular assignment is
   * caught as a contradiction instead of slipping through.
   */
  propagate(grid: Int8Array, seedRows: number[], seedCols: number[]): Status {
    const { width: W, height: H, rows, cols } = this.p;
    const sc = this.sc;
    const inQueue = new Uint8Array(H + W);
    const stack: number[] = [];
    for (const y of seedRows) {
      if (!inQueue[y]) {
        inQueue[y] = 1;
        stack.push(y);
      }
    }
    for (const x of seedCols) {
      const id = H + x;
      if (!inQueue[id]) {
        inQueue[id] = 1;
        stack.push(id);
      }
    }
    while (stack.length > 0) {
      const id = stack.pop()!;
      inQueue[id] = 0;
      if (id < H) {
        const y = id;
        const line = sc.line;
        const out = sc.out;
        for (let x = 0; x < W; x++) line[x] = grid[y * W + x]!;
        this.work++;
        if (!solveLine(line, W, rows[y]!, out, sc)) return 'contradiction';
        for (let x = 0; x < W; x++) {
          if (out[x] !== UNKNOWN && out[x] !== line[x]) {
            grid[y * W + x] = out[x]!;
            const cid = H + x;
            if (!inQueue[cid]) {
              inQueue[cid] = 1;
              stack.push(cid);
            }
          }
        }
      } else {
        const x = id - H;
        const line = sc.line;
        const out = sc.out;
        for (let y = 0; y < H; y++) line[y] = grid[y * W + x]!;
        this.work++;
        if (!solveLine(line, H, cols[x]!, out, sc)) return 'contradiction';
        for (let y = 0; y < H; y++) {
          if (out[y] !== UNKNOWN && out[y] !== line[y]) {
            grid[y * W + x] = out[y]!;
            if (!inQueue[y]) {
              inQueue[y] = 1;
              stack.push(y);
            }
          }
        }
      }
    }
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
    return 'solved';
  }

  /** Propagate a fresh grid with every line seeded. */
  propagateAll(grid: Int8Array): Status {
    const rows: number[] = [];
    const cols: number[] = [];
    for (let y = 0; y < this.p.height; y++) rows.push(y);
    for (let x = 0; x < this.p.width; x++) cols.push(x);
    return this.propagate(grid, rows, cols);
  }

  /** A copy of `grid` with one cell set and propagated; null on contradiction. */
  trial(grid: Int8Array, cell: number, value: number): Int8Array | null {
    const g = grid.slice();
    g[cell] = value;
    const y = (cell / this.p.width) | 0;
    const x = cell % this.p.width;
    const st = this.propagate(g, [y], [x]);
    if (st === 'contradiction') return null;
    return g;
  }

  isFull(grid: Int8Array): boolean {
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return false;
    return true;
  }

  /**
   * Probing on `grid` (changed in place; must already be at a propagation fixed point): each
   * unknown cell is tried filled and empty on a copy; a value whose trial contradicts is ruled
   * out (the other trial's grid is adopted), and cells both trials settle the same way are kept.
   * Passes repeat until nothing moves or the work budget is hit. As a side effect, statA/statB
   * record how many cells each cell's two trials settled — the search branches on those numbers.
   */
  probe(grid: Int8Array, budget: number): Status {
    this.statA.fill(0);
    this.statB.fill(0);
    for (let moved = true; moved; ) {
      moved = false;
      for (let cell = 0; cell < grid.length; cell++) {
        if (grid[cell] !== UNKNOWN) continue;
        if (this.work > budget) return 'stuck';
        const a = this.trial(grid, cell, FILLED);
        if (a === null) {
          const b = this.trial(grid, cell, EMPTY);
          if (b === null) return 'contradiction';
          grid.set(b);
          moved = true;
          continue;
        }
        if (this.isFull(a)) {
          grid.set(a);
          return 'solved';
        }
        const b = this.trial(grid, cell, EMPTY);
        if (b === null) {
          grid.set(a);
          moved = true;
          continue;
        }
        if (this.isFull(b)) {
          grid.set(b);
          return 'solved';
        }
        // Both values possible: record the trial statistics, keep whatever both trials agree on.
        let sa = 0;
        let sb = 0;
        const seedRows = new Set<number>();
        const seedCols = new Set<number>();
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && a[i] !== UNKNOWN) sa++;
          if (grid[i] === UNKNOWN && b[i] !== UNKNOWN) sb++;
          if (grid[i] === UNKNOWN && a[i] !== UNKNOWN && a[i] === b[i]) {
            grid[i] = a[i]!;
            seedRows.add((i / this.p.width) | 0);
            seedCols.add(i % this.p.width);
          }
        }
        this.statA[cell] = sa;
        this.statB[cell] = sb;
        if (seedRows.size > 0) {
          const st = this.propagate(grid, [...seedRows], [...seedCols]);
          if (st !== 'stuck') return st;
          moved = true;
        }
      }
    }
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
    return 'solved';
  }

  /**
   * Depth-first search: `grid` enters propagated; each node is probed, then branches on the cell
   * whose two probe trials both settle a lot (ties: the larger total), trying first the value
   * whose trial settled more — or the other one when `preferSettled` is false, which gives the
   * second phase a genuinely different tree. Returns a solved grid or null; sets this.aborted
   * when the work budget runs out.
   */
  dfs(grid: Int8Array, preferSettled: boolean, workBudget: number): Int8Array | null {
    if (this.aborted) return null;
    if (this.work > workBudget) {
      this.aborted = true;
      return null;
    }
    this.noteBest(grid);
    const status = this.probe(grid, workBudget);
    if (status === 'contradiction') return null;
    if (status === 'solved') return grid;
    if (this.work > workBudget) {
      this.aborted = true;
      return null;
    }
    this.noteBest(grid);
    let best = -1;
    let bestMin = -1;
    let bestSum = -1;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      const mn = Math.min(this.statA[cell]!, this.statB[cell]!);
      const sm = this.statA[cell]! + this.statB[cell]!;
      if (mn > bestMin || (mn === bestMin && sm > bestSum)) {
        bestMin = mn;
        bestSum = sm;
        best = cell;
      }
    }
    if (best < 0) return grid; // no unknowns left (defensive; probe reports 'solved' first)
    const settledFirst = this.statA[best]! >= this.statB[best]! ? FILLED : EMPTY;
    const first = preferSettled ? settledFirst : settledFirst === FILLED ? EMPTY : FILLED;
    for (const v of [first, first === FILLED ? EMPTY : FILLED]) {
      const child = this.trial(grid, best, v);
      if (child === null) continue;
      if (this.isFull(child)) return child;
      const r = this.dfs(child, preferSettled, workBudget);
      if (r !== null) return r;
      if (this.aborted) return null;
    }
    return null;
  }

  /**
   * Solve the puzzle in two phases within a total work allowance (line solves, never time): the
   * first phase gets 60% of it, the second (opposite value preference) the rest. The caller sizes
   * the allowance from a set-level budget, so the whole set stays inside the 60 s wall even when
   * several puzzles refuse to solve. Always returns a grid.
   */
  solve(allowance: number): Int8Array {
    const { width: W, height: H } = this.p;
    const startWork = this.work;
    const cap1 = startWork + Math.ceil(allowance * 0.6);
    const cap2 = startWork + allowance;
    const g = new Int8Array(W * H);
    if (this.propagateAll(g) === 'solved') return g;
    this.noteBest(g);
    {
      this.aborted = false;
      const r = this.dfs(g.slice(), true, cap1);
      if (r !== null) return r;
    }
    {
      this.aborted = false;
      const start = new Int8Array(W * H);
      if (this.propagateAll(start) === 'solved') return start;
      const r = this.dfs(start, false, cap2);
      if (r !== null) return r;
    }
    // Fallback: the most-settled consistent grid seen, unknowns written empty by the caller.
    return this.best ?? g;
  }
}

// ---------------------------------------------------------------------------
// Main

function gridText(p: Puzzle, grid: Int8Array): string {
  const lines: string[] = [];
  for (let y = 0; y < p.height; y++) {
    let s = '';
    for (let x = 0; x < p.width; x++) s += grid[y * p.width + x] === FILLED ? '#' : '.';
    lines.push(s);
  }
  return lines.join('\n') + '\n';
}

function main(): void {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  let ids: string[] = [];
  try {
    ids = readdirSync(I).sort();
  } catch {
    return;
  }
  // One set-level work budget (line solves) shared by all instances, spent in id order: puzzles
  // that solve cheaply leave their share to the harder ones, and no instance may eat more than
  // its size cap or what is left of the budget. Sized so the whole set stays well under 60 s.
  const SET_BUDGET = 1000000;
  let spent = 0;
  for (const id of ids) {
    let puzzle: Puzzle | null = null;
    try {
      puzzle = readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
    } catch {
      puzzle = null;
    }
    mkdirSync(join(O, id), { recursive: true });
    if (puzzle === null || puzzle.width <= 0 || puzzle.height <= 0) continue;
    const area = puzzle.width * puzzle.height;
    const sizeCap = area <= 1200 ? 150000 : area <= 2500 ? 400000 : 220000;
    const allowance = Math.max(20000, Math.min(sizeCap, SET_BUDGET - spent));
    let grid: Int8Array;
    const solver = new Solver(puzzle);
    try {
      grid = solver.solve(allowance);
    } catch {
      grid = new Int8Array(puzzle.width * puzzle.height); // all unknown -> all '.' in the text
    }
    spent += solver.work;
    writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
  }
}

main();
