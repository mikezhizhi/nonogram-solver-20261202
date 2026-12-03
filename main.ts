// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
//
// Strategy (all deterministic; budgets are counted in line-solve work, never
// in wall-clock time, so two runs on the same set write identical bytes):
//   1. Exact line solving by forward/backward DP, propagated to a fixed point.
//   2. Single-cell probing ("failed literal" detection): try every unknown
//      cell both ways with propagation; a value that contradicts is ruled
//      out, cells both trials agree on are fixed. Bounded by work.
//   3. Depth-first search branching on the most constrained cell, with
//      propagation at every node. Bounded by work.
//   4. If the budget runs out, the best partial grid is written with
//      unknown cells as '.' so the answer is always in the stated format.
//
// Input:  /input/<id>/puzzle.txt (or $MAKEFUN_INPUT_DIR); output:
// /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR). One run answers a
// whole set of 10 instances within one shared work budget.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------- parsing
function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

function lineClue(cells) {
  const out = [];
  let run = 0;
  for (const c of cells) {
    if (c === FILLED) run++;
    else if (run > 0) { out.push(run); run = 0; }
  }
  if (run > 0) out.push(run);
  return out;
}

function verify(puzzle, grid) {
  const { width: W, height: H, rows, cols } = puzzle;
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < H; y++) {
    if (!same(lineClue(grid.subarray(y * W, (y + 1) * W)), rows[y])) return false;
  }
  for (let x = 0; x < W; x++) {
    const col = [];
    for (let y = 0; y < H; y++) col.push(grid[y * W + x]);
    if (!same(lineClue(col), cols[x])) return false;
  }
  return true;
}

// ------------------------------------------------------- exact line solving
// solveLine(line, clue, out, scr): cells every placement of the blocks
// consistent with `line` agrees on are written to `out` (FILLED / EMPTY /
// UNKNOWN). Returns false when no placement fits the known cells.
// Forward DP: fwd[j][i] = blocks 0..j-1 fit inside [0, i).
// Backward DP: bwd[j][i] = blocks j..k-1 fit inside [i, L).
// `scr` is a reusable scratch area sized for the puzzle's largest line, so
// the hot loop allocates nothing per call.
function solveLine(line, clue, out, scr) {
  const L = line.length;
  const k = clue.length;
  const emptyBefore = scr.emptyBefore;
  const filledBefore = scr.filledBefore;
  for (let i = 0; i < L; i++) {
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
    filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a, b) => emptyBefore[b] - emptyBefore[a] === 0;
  const noFilled = (a, b) => filledBefore[b] - filledBefore[a] === 0;

  const W1 = L + 1;
  const fwd = scr.fwd;
  // The DP reads edge cells (fwd[j*W1+0], bwd[j*W2+L]) that its loops do
  // not write; with a reused scratch they must start at 0 every call.
  fwd.fill(0, 0, (k + 1) * W1);
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    for (let i = 1; i <= L; i++) {
      let ok = fwd[j * W1 + i - 1] === 1 && line[i - 1] !== FILLED;
      const s = i - len;
      if (!ok && s >= 0 && noEmpty(s, i)) {
        ok = j === 1 ? fwd[s] === 1
          : (s >= 1 && line[s - 1] !== FILLED && fwd[(j - 1) * W1 + s - 1] === 1);
      }
      fwd[j * W1 + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W1 + L] !== 1) return false;

  const W2 = L + 2;
  const bwd = scr.bwd;
  bwd.fill(0, 0, (k + 1) * W2);
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[j * W2 + i + 1] === 1;
      const e = i + len;
      if (!ok && e <= L && noEmpty(i, e)) {
        ok = j === k - 1 ? bwd[k * W2 + e] === 1
          : (e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1);
      }
      bwd[j * W2 + i] = ok ? 1 : 0;
    }
  }

  // A cell can be empty when some split of the blocks leaves it uncovered;
  // it can be filled when some block placement covers it.
  const canEmpty = scr.canEmpty;
  canEmpty.fill(0, 0, L);
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) { canEmpty[c] = 1; break; }
    }
  }
  const fillMark = scr.fillMark;
  fillMark.fill(0, 0, L + 1);
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? fwd[s] === 1
        : (s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1);
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? bwd[k * W2 + e] === 1
        : (e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1);
      if (!right) continue;
      fillMark[s]++;
      fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    const f = run > 0;
    const e = canEmpty[c] === 1;
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

// Scratch buffers for one puzzle's largest line. K = max blocks in any
// clue, Lm = max line length (max(width, height)).
function makeScratch(puzzle) {
  let K = 0;
  let Lm = Math.max(puzzle.width, puzzle.height);
  for (const c of [...puzzle.rows, ...puzzle.cols]) if (c.length > K) K = c.length;
  return {
    fwd: new Uint8Array((K + 1) * (Lm + 1)),
    bwd: new Uint8Array((K + 1) * (Lm + 2)),
    emptyBefore: new Int32Array(Lm + 1),
    filledBefore: new Int32Array(Lm + 1),
    canEmpty: new Uint8Array(Lm),
    fillMark: new Int32Array(Lm + 1),
  };
}

// ------------------------------------------------------------- propagation
// Propagate exact line solving to a fixed point. `budget` counts solveLine
// calls through `work`; when it runs out the status is 'out' (caller treats
// it as 'stuck' for that attempt). Returns 'solved' | 'stuck' |
// 'contradiction' | 'out'. dirtyRows/dirtyCols optionally restrict the first
// pass to the lines touching a freshly set cell.
function propagate(puzzle, grid, work, scr, dirtyRows = null, dirtyCols = null) {
  const { width: W, height: H, rows, cols } = puzzle;
  const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
  const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
  const rowBuf = new Int8Array(W);
  const rowOut = new Int8Array(W);
  const colBuf = new Int8Array(H);
  const colOut = new Int8Array(H);
  for (let more = true; more;) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x];
        if (rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work.n > work.limit) return 'out';
      if (!solveLine(rowBuf, rows[y], rowOut, scr)) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x];
        if (colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work.n > work.limit) return 'out';
      if (!solveLine(colBuf, cols[x], colOut, scr)) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] === UNKNOWN) return 'stuck';
  }
  return verify(puzzle, grid) ? 'solved' : 'contradiction';
}

// Trial: set one cell, propagate on a copy, from that cell's lines only.
function trial(puzzle, grid, cell, value, work, scr) {
  const { width: W, height: H } = puzzle;
  const g = grid.slice();
  g[cell] = value;
  const dr = new Uint8Array(H);
  const dc = new Uint8Array(W);
  dr[(cell / W) | 0] = 1;
  dc[cell % W] = 1;
  const status = propagate(puzzle, g, work, scr, dr, dc);
  return { grid: g, status };
}

// ----------------------------------------------------------------- probing
// Full single-cell probing until a pass moves nothing or the work budget
// runs out. Returns 'solved' | 'stuck' | 'contradiction' | 'out'.
function probe(puzzle, grid, work, scr) {
  let status = propagate(puzzle, grid, work, scr);
  if (status !== 'stuck') return status;
  const countUnknown = () => {
    let n = 0;
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) n++;
    return n;
  };
  for (let moved = true; moved;) {
    moved = false;
    const unkBefore = countUnknown();
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      if (work.n > work.limit) return 'out';
      const a = trial(puzzle, grid, cell, FILLED, work, scr);
      if (a.status === 'solved') { grid.set(a.grid); return 'solved'; }
      const b = trial(puzzle, grid, cell, EMPTY, work, scr);
      if (work.n > work.limit) return 'out';
      if (b.status === 'solved' && a.status === 'contradiction') {
        grid.set(b.grid);
        return 'solved';
      }
      if (a.status === 'contradiction' && b.status === 'contradiction') {
        return 'contradiction';
      }
      let changed = false;
      if (a.status === 'contradiction') { grid.set(b.grid); changed = true; }
      else if (b.status === 'contradiction') { grid.set(a.grid); changed = true; }
      else {
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
            grid[i] = a.grid[i];
            changed = true;
          }
        }
        if (changed) {
          status = propagate(puzzle, grid, work, scr);
          if (status !== 'stuck') return status;
        }
      }
      if (changed) moved = true;
    }
    if (moved) {
      // A pass that settles almost nothing will not crack this puzzle by
      // probing; stop spending the shared budget here and let search try.
      const settled = unkBefore - countUnknown();
      if (settled < Math.max(2, (unkBefore / 200) | 0)) return 'stuck';
    }
  }
  return 'stuck';
}

// ------------------------------------------------------------- branch cell
// The unknown cell of the line (row or column) with the fewest unknowns;
// ties go to the cell whose row + column unknown counts are smallest, then
// to the lowest index. Deterministic.
function branchCell(puzzle, grid) {
  const { width: W, height: H } = puzzle;
  const rowUnk = new Int32Array(H);
  const colUnk = new Int32Array(W);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) { rowUnk[y]++; colUnk[x]++; }
    }
  }
  let bestLine = Infinity;
  for (let y = 0; y < H; y++) if (rowUnk[y] > 0 && rowUnk[y] < bestLine) bestLine = rowUnk[y];
  for (let x = 0; x < W; x++) if (colUnk[x] > 0 && colUnk[x] < bestLine) bestLine = colUnk[x];
  let best = -1;
  let bestScore = Infinity;
  for (let y = 0; y < H; y++) {
    if (rowUnk[y] !== bestLine) continue;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] !== UNKNOWN) continue;
      const s = rowUnk[y] + colUnk[x];
      if (s < bestScore) { bestScore = s; best = y * W + x; }
    }
  }
  for (let x = 0; x < W; x++) {
    if (colUnk[x] !== bestLine) continue;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] !== UNKNOWN) continue;
      const s = rowUnk[y] + colUnk[x];
      if (s < bestScore) { bestScore = s; best = y * W + x; }
    }
  }
  return best;
}

// ------------------------------------------------------------ depth-first
function dfs(puzzle, grid, work, scr, depth = 0) {
  const status = propagate(puzzle, grid, work, scr);
  if (status === 'solved') return grid;
  if (status !== 'stuck') return null;
  if (work.n > work.limit || depth > 1500) return null;
  const cell = branchCell(puzzle, grid);
  if (cell < 0) return null;
  for (const v of [FILLED, EMPTY]) {
    const g = grid.slice();
    g[cell] = v;
    const found = dfs(puzzle, g, work, scr, depth + 1);
    if (found) return found;
    if (work.n > work.limit) return null;
  }
  return null;
}

// ------------------------------------------------------------ per puzzle
function solvePuzzle(puzzle, work, scr) {
  const grid = new Int8Array(puzzle.width * puzzle.height);
  const cells = grid.length;
  // Probing is the expensive phase; cap it by puzzle size so the big
  // instances cannot eat the whole shared budget before the small ones
  // (small ones are solved first anyway, see main()).
  const probeCap = cells <= 900 ? 40000 : cells <= 2500 ? 120000 : 8000;
  const probeWork = { n: 0, limit: Math.min(work.limit, work.n + probeCap) };
  // Share one counter: probeWork counts against the same global budget.
  probeWork.n = work.n;
  const pStatus = probe(puzzle, grid, probeWork, scr);
  work.n = probeWork.n;
  if (pStatus === 'solved') return grid;
  if (pStatus === 'contradiction') return grid; // cannot happen on a valid puzzle
  // Search with whatever global budget remains for this puzzle.
  const found = dfs(puzzle, grid, work, scr);
  if (found) return found;
  return grid; // partial: unknowns are written as '.'
}

function gridText(puzzle, grid) {
  const { width: W, height: H } = puzzle;
  const out = [];
  for (let y = 0; y < H; y++) {
    let row = '';
    for (let x = 0; x < W; x++) row += grid[y * W + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

// ------------------------------------------------------------------- main
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// One shared work budget for the whole set (line solves). Calibrated so a
// local run stays well inside the 60 s wall; the sandbox is slower, so the
// budget is deliberately conservative.
const TOTAL_WORK = 180000;
const work = { n: 0, limit: TOTAL_WORK };

const ids = readdirSync(I).sort();
// Solve smallest first: they are the cheapest wins, and a hard big puzzle
// must not starve them. Output is written per id regardless of order.
const order = ids.slice().sort((a, b) => {
  const pa = parsePuzzle(readFileSync(join(I, a, 'puzzle.txt'), 'utf8'));
  const pb = parsePuzzle(readFileSync(join(I, b, 'puzzle.txt'), 'utf8'));
  const da = pa.width * pa.height - pb.width * pb.height;
  return da !== 0 ? da : (a < b ? -1 : 1);
});
const solved = new Map();
for (const id of order) {
  const puzzle = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  // Reserve a little budget for the remaining puzzles: never spend the last
  // 40k work on one puzzle unless it is the last one left.
  const remaining = order.length - [...solved.keys()].length;
  const savedLimit = work.limit;
  if (remaining > 1) work.limit = Math.min(work.limit, work.n + 120000);
  const grid = solvePuzzle(puzzle, work, makeScratch(puzzle));
  work.limit = savedLimit;
  solved.set(id, gridText(puzzle, grid));
}
for (const id of ids) {
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), solved.get(id));
}
