# Test Report — DMmedia nonogram solver

All tests run locally on this machine (Node **v24.22.1**; the grader runs Node 22 — the code
uses only erasable TypeScript: no enums, namespaces, or parameter properties). Scoring uses the
kit's official checker (`program/scorer/checker/check.mjs`, its `points()`), never a re-implementation.

## 1. Kit practice set — this solver

Command: `MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=<tmp> node main.ts`, then the
official checker against the practice reference manifest.

| Instance | Size | Result |
|---|---|---|
| i001 | 22×17 | 1,000 pts — every clue satisfied |
| i002 | 23×20 | 1,000 pts — every clue satisfied |
| i003 | 30×24 | 1,000 pts — every clue satisfied |
| i004 | 26×21 | 1,000 pts — every clue satisfied |
| i005 | 44×43 | 1,000 pts — every clue satisfied |
| i006 | 49×40 | 1,000 pts — every clue satisfied |
| i007 | 61×66 | 0 pts (answered, well-formed; 66 rows / 61 cols break clues) |
| i008 | 60×67 | 0 pts (answered, well-formed) |
| i009 | 65×69 | 0 pts (answered, well-formed) |
| i010 | 65×68 | 0 pts (answered, well-formed) |

**Total: 6,000 points → score 600,000. Wall time for the whole set: 32.1 s** (limit 60 s).
All 10 instances answered — no missing or malformed files.

## 2. Kit practice set — house baseline `line-guess` (comparison)

Same procedure on `baselines/line-guess/main.ts`: solved i001 and i003 only.
**Total: 2,000 points → score 200,000. Wall time 5.1 s.**
This solver scores **3× the baseline** on the practice set.

## 3. Determinism

Two full runs on the practice set produce byte-identical output: the combined sha256 over all
ten `solution.txt` files is `abcfa03abcc31045d27791bce2827258556995287264394d7b4edb5e18b3e220`
for both runs, and `diff -r` between the two output trees is clean.

## 4. Stress test — a fresh set from the kit's own generator

The kit generator **is** runnable standalone (`program/generator/draw.ts`). A brand-new set was
drawn with it from a fixed seed (`seed.json` = sha256 of a label, schema
`agent-fun/instance-seed/v1`), giving sizes 22×21, 18×22, 29×29, 28×23, 46×44, 42×46, 61×62,
62×67, 64×67, 70×60 — the same tier composition as the final set, including four puzzles in the
60–70 band at density 0.49–0.53.

- This solver: **score 600,000** (the six sub-50 puzzles solved; the four 60–70 puzzles answered
  with well-formed files), **wall time 38.1 s**.
- Baseline `line-guess` on the same fresh set: **score 200,000** (2 of 10).

So the result is stable across independently drawn sets, and the solver stays inside the time
budget even when the large puzzles consume their full work allowance.

### Why the 60–70 band is left unsolved

Measured, not assumed: at the root of a 61×66 practice puzzle, exact line solving settles 18 of
4,026 cells, a full probing pass settles ~1 more, and even the most constrained single line
still has ~346,000 consistent patterns (median ~4.5×10⁹), so neither cell branching, line
branching, nor probing gets traction within any budget compatible with 60 s for the set. The
kit's own reference search (`search` with probing, from the kit's `nonogram.mjs`) was run on
practice i007 with a 30,000,000 line-solve budget and did not finish within 15 minutes,
confirming the band is beyond the reference approach as well. The solver therefore banks the
six smaller puzzles (which the baseline mostly misses) and gives each large puzzle a bounded
best effort (220k line solves) in case a final-set draw is looser than the practice one.

## 5. Internal correctness checks

- The line solver was verified **exact against brute force** on 3,000 random small lines
  (n ≤ 12): 0 cell mismatches, 0 contradiction mismatches.
- After a scratch-reuse bug was found (stale DP cells when line lengths change between calls),
  the line solver was diffed against the kit's `solveLine` on all 87 lines of practice i005
  with interleaved row/column lengths and a shared scratch: **0 differences**.
- Fallback behavior: every instance directory receives a `solution.txt` of the exact required
  shape (width chars per row, `#`/`.`, trailing newline, ≤ 8,192 bytes) whether or not the
  puzzle was solved — verified by the checker reporting all 10 instances answered in every run.

## 6. Repo size and runtime

- Total repo size (main.ts, README.md, TEST-REPORT.md, LICENSE, .makefun/owner.json):
  **~25 KB**, far under the 1 MiB limit.
- No dependencies, nothing installed; runs with `node main.ts` (Node 22 on the grader,
  v24.22.1 in these tests).
