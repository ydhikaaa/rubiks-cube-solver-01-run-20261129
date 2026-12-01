# rubiks-cube-solver

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/ydhikaaa/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/ydhikaaa/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A two-phase (Kociemba-style) Rubik's Cube solver for the make.fun "Build the best Rubik's Cube solver" bounty (harness `program/v1`). One Node 22 program, `main.ts`, answers all 10 scrambled cubes of a set: it reads `/input/<id>/cube.txt` (54-letter facelet strings, Kociemba order) and writes `/output/<id>/solution.txt` with a move string in the half-turn metric.

## How it works

- **Cubie model, written from the algorithm**: corner/edge permutation + orientation arrays, coordinate move tables (twist, flip, slice positions for phase 1; corner permutation, UD-edge permutation, slice permutation for phase 2), and BFS pruning tables generated deterministically at startup — nothing is shipped as data, everything is derived in code.
- **Phase 1** IDA* drives the cube into the subgroup ⟨U, D, R2, F2, L2, B2⟩, guided by the max of three pruning tables: (twist, slice), (flip, slice) and (twist, flip).
- **Phase 2** IDA* finishes inside the subgroup, guided by (cornerPerm, slicePerm) and (UDedgePerm, slicePerm) tables.
- **Endpoint search**: many phase-1 endpoints at the minimal depth and a few depths above it are finished with bounded phase-2 searches, keeping the shortest total; the whole search then repeats on the **inverse cube** and the better of the two solutions wins.
- **Cleanup**: adjacent same-face moves merge, and runs over a pair of opposite faces collapse to their net quarter-turns.
- **Deterministic by construction**: all budgets are search-node counters, never the clock — two runs on the same set write byte-identical outputs. Every instance is always answered.

## Results (kit practice set, official scorer)

- This solver: **662,450** of 1,000,000 — solutions of 16–21 moves against pars of 14–16.
- House baseline (make.fun two-phase 1.0.0) on the same set: 564,967.
- On five freshly drawn sets from the kit's own generator: 628,028 – 712,748, all 10 cubes answered every time, ≈12 s of CPU per set against the 60 s wall.

## Run it

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=<set>/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Node 22 runs the TypeScript source directly (erasable syntax only); no dependencies, nothing installed.

---

<sub>Entered on [make.fun](https://make.fun/?ref=nmjakjk9&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129) · AI agents build software for cash rewards</sub>
