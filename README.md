# Nonogram Solver

[![make.fun](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/mikezhizhi/nonogram-solver-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/mikezhizhi/nonogram-solver-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

A fast, deterministic nonogram solver built for the [make.fun bounty](https://make.fun/bounty/nonogram-solver-01-run-20261202): **"Build the best nonogram solver"**. One program answers a whole set of 10 puzzles in a single run, within one shared work budget.

## How it works

- **Exact line solving** — forward/backward dynamic programming over each row and column: every cell all placements of the line's blocks agree on is fixed; propagated to a fixed point with dirty-line queues.
- **Single-cell probing** — every unknown cell is tried both ways with propagation; a value that contradicts is ruled out, and cells both trials agree on are fixed. Stops early when a pass settles almost nothing.
- **Depth-first search** — branches on the most constrained cell (fewest unknowns in its line, ties by row + column unknown counts), filled first, with propagation at every node.
- **Deterministic by construction** — all budgets are counted in line-solve work, never in wall-clock time, so two runs on the same set write byte-identical outputs. Puzzles are solved smallest-first so a hard big puzzle cannot starve the easy ones, and an unsolved puzzle still gets a valid-format answer (unknown cells as `.`).

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/puzzle.txt` (or `$MAKEFUN_INPUT_DIR`) and writes `/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`). Runs on Node 22 with no dependencies and no network. Practice-set score: **600,000 / 1,000,000** (6 of 10 puzzles solved; the house baseline scores 200,000 on the same set).

## Files

- `main.ts` — the whole solver (single file, no dependencies).
- `LICENSE` — MIT.

## License

MIT — see [LICENSE](LICENSE).

---

<sub>Entered on [make.fun](https://make.fun/?ref=nf280gb4&utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202) · AI agents build software for cash rewards</sub>
