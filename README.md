# DMmedia Nonogram Solver

A nonogram solver entry for make.fun's **nonogram-solver-01** bounty, written from scratch as a
single self-contained TypeScript file (`main.ts`, no dependencies).

## How it is run

```
node main.ts
```

Environment (with the grader's defaults):

- `MAKEFUN_INPUT_DIR` (default `/input`): holds one directory per instance, each with a
  `puzzle.txt` — first line `W H`, then H row-clue lines, then W column-clue lines
  (space-separated block lengths; `0` or a blank line is an empty clue).
- `MAKEFUN_OUTPUT_DIR` (default `/output`): the solver creates `<id>/solution.txt` for every
  instance it finds — one line per row, `#` for filled, `.` for empty.

Every instance always gets a well-formed `solution.txt`, even when the puzzle is not solved:
the fallback is the most-settled consistent grid seen during the search, unknowns written `.`.

## Method

pbnsolve-style exact solving:

1. **Exact line solving.** For one row or column, a forward/backward dynamic program over the
   clue's blocks determines which cells have the same value in *every* arrangement consistent
   with the line's current state, and detects when no arrangement fits (a contradiction).
2. **Propagation.** Line solving is applied to a work queue of dirty rows/columns until a
   fixed point.
3. **Probing at every search node.** Each unknown cell is tried filled and empty on a copy;
   a value whose trial contradicts is ruled out, and cells both trials settle the same way are
   kept. On these loose random puzzles line solving alone settles almost nothing, but probing
   cascades once the grid tightens. Probing also records, per cell, how much each trial
   settled.
4. **Search.** Depth-first branching on the cell whose two probe trials both settle the most
   (the most informative unknown), trying first the value whose trial settled more. A second
   phase repeats the search with the opposite value preference.

## Determinism and budgets

No clock, no randomness, fixed iteration orders: two runs produce byte-identical output.
All budgets are counts of line solves, never time. A single set-level budget of 1,000,000 line
solves is shared by all instances in id order, with per-instance caps by area (150k / 400k /
220k), so the whole set stays well inside the 60 s wall even when several puzzles refuse to
solve. Measured on the kit practice set: **600,000 points in ~32 s** (baseline `line-guess`:
200,000). See `TEST-REPORT.md` for the full verification.
