# Nonogram Solver

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/GXX-GXF/nonogram-solver-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/GXX-GXF/nonogram-solver-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

Entry for the [make.fun](https://make.fun) bounty "Build the best nonogram
solver" (nonogram-solver-01-run-20261202).

`main.ts` solves every nonogram instance in one run under Node 22, with no
dependencies. It reads each `puzzle.txt` under the input directory and writes
a `solution.txt` grid of `#` and `.` cells that satisfies every row and
column clue.

How it works:

- An exact line solver (block-placement DP) computes the forced cells of any
  row or column, and an event-queue propagator runs it to a fixed point.
- Belief propagation over row/column automaton factors gives posterior
  marginals for the unknown cells.
- A deterministic depth-first search branches on batches of the most
  confident cells, each individually backtrackable, and switches to exact
  branching on the tightest line in the endgame.
- The search budget counts line operations, never the clock, so two runs on
  the same input write the same bytes.
