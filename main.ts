import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Deterministic work budget, counted in line operations (exact line solves and BP line
// marginals). Never the clock: two runs on the same input write the same bytes.
let workLeft = 0;
let workOut = false;


function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

// ---------- Exact line solver (block-placement DP) ----------
// Reused scratch buffers; lines are at most 70 cells with at most 35 blocks here.
const MAXL = 128;
const MAXK = 64;
const emptyPref = new Int32Array(MAXL + 1);
const filledPref = new Int32Array(MAXL + 1);
const fwd = new Uint8Array((MAXK + 1) * (MAXL + 1));
const bwd = new Uint8Array((MAXK + 1) * (MAXL + 2));
const fillMark = new Int32Array(MAXL + 1);

// Writes forced cells for `line` into `out`; returns false on contradiction.
function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  for (let i = 0; i < L; i++) {
    emptyPref[i + 1] = emptyPref[i] + (line[i] === EMPTY ? 1 : 0);
    filledPref[i + 1] = filledPref[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a, b) => emptyPref[b] - emptyPref[a] === 0;
  const noFilled = (a, b) => filledPref[b] - filledPref[a] === 0;
  const W1 = L + 1;
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1;
    const prev = (j - 1) * W1;
    fwd[base] = 0;
    for (let i = 1; i <= L; i++) {
      let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
      const s = i - len;
      if (!ok && s >= 0 && noEmpty(s, i)) {
        ok = j === 1 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
      }
      fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W1 + L] !== 1) return false;
  const W2 = L + 2;
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2;
    const next = (j + 1) * W2;
    bwd[base + L] = 0;
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
      const e = i + len;
      if (!ok && e <= L && noEmpty(i, e)) {
        ok = j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
      }
      bwd[base + i] = ok ? 1 : 0;
    }
  }
  for (let i = 0; i <= L; i++) fillMark[i] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      fillMark[s]++;
      fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    const cell = line[c];
    if (cell !== UNKNOWN) {
      out[c] = cell;
      continue;
    }
    const canFill = run > 0;
    let canEmpty = false;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) {
        canEmpty = true;
        break;
      }
    }
    if (!canFill && !canEmpty) return false;
    out[c] = canFill && canEmpty ? UNKNOWN : canFill ? FILLED : EMPTY;
  }
  return true;
}

function lineClueOf(cells) {
  const out = [];
  let run = 0;
  for (const c of cells) {
    if (c === FILLED) run++;
    else if (run > 0) {
      out.push(run);
      run = 0;
    }
  }
  if (run > 0) out.push(run);
  return out;
}

function sameClue(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function verify(puzzle, grid) {
  const { width: W, height: H, rows, cols } = puzzle;
  for (let y = 0; y < H; y++) {
    if (!sameClue(lineClueOf(grid.subarray(y * W, (y + 1) * W)), rows[y])) return false;
  }
  const col = new Int8Array(H);
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) col[y] = grid[y * W + x];
    if (!sameClue(lineClueOf(col), cols[x])) return false;
  }
  return true;
}

function countUnknown(grid) {
  let n = 0;
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) n++;
  return n;
}

// Exact propagation to a fixed point with an event queue of dirty lines.
function propagate(puzzle, grid, seedCell = -1) {
  const { width: W, height: H, rows, cols } = puzzle;
  const totalLines = H + W;
  const inQueue = new Uint8Array(totalLines);
  const queue = [];
  const push = (line) => {
    if (!inQueue[line]) {
      inQueue[line] = 1;
      queue.push(line);
    }
  };
  if (seedCell >= 0) {
    push((seedCell / W) | 0);
    push(H + (seedCell % W));
  } else {
    for (let l = 0; l < totalLines; l++) push(l);
  }
  const lineBuf = new Int8Array(Math.max(W, H));
  const outBuf = new Int8Array(Math.max(W, H));
  let head = 0;
  while (head < queue.length) {
    const line = queue[head++];
    inQueue[line] = 0;
    if (workLeft-- <= 0) {
      workOut = true;
      return 'stuck';
    }
    if (line < H) {
      const y = line;
      let unknownInLine = 0;
      for (let x = 0; x < W; x++) {
        lineBuf[x] = grid[y * W + x];
        if (lineBuf[x] === UNKNOWN) unknownInLine++;
      }
      if (unknownInLine === 0) {
        if (!sameClue(lineClueOf(lineBuf.subarray(0, W)), rows[y])) return 'contradiction';
        continue;
      }
      if (!solveLine(lineBuf.subarray(0, W), rows[y], outBuf)) return 'contradiction';
      for (let x = 0; x < W; x++) {
        const idx = y * W + x;
        if (outBuf[x] !== grid[idx]) {
          grid[idx] = outBuf[x];
          push(H + x);
        }
      }
    } else {
      const x = line - H;
      let unknownInLine = 0;
      for (let y = 0; y < H; y++) {
        lineBuf[y] = grid[y * W + x];
        if (lineBuf[y] === UNKNOWN) unknownInLine++;
      }
      if (unknownInLine === 0) {
        if (!sameClue(lineClueOf(lineBuf.subarray(0, H)), cols[x])) return 'contradiction';
        continue;
      }
      if (!solveLine(lineBuf.subarray(0, H), cols[x], outBuf)) return 'contradiction';
      for (let y = 0; y < H; y++) {
        const idx = y * W + x;
        if (outBuf[y] !== grid[idx]) {
          grid[idx] = outBuf[y];
          push(y);
        }
      }
    }
  }
  if (countUnknown(grid) > 0) return 'stuck';
  return verify(puzzle, grid) ? 'solved' : 'contradiction';
}

// ---------- Belief propagation over row/column automaton factors ----------
function buildAutomaton(clue) {
  const k = clue.length;
  const id = new Map();
  const states = [];
  const add = (j, r) => {
    const key = j * 128 + r;
    if (!id.has(key)) {
      id.set(key, states.length);
      states.push([j, r]);
    }
    return id.get(key);
  };
  for (let j = 0; j <= k; j++) add(j, 0);
  for (let j = 0; j < k; j++) for (let r = 1; r <= clue[j]; r++) add(j, r);
  const S = states.length;
  const onEmpty = new Int32Array(S).fill(-1);
  const onFill = new Int32Array(S).fill(-1);
  for (let s = 0; s < S; s++) {
    const [j, r] = states[s];
    if (r === 0) {
      onEmpty[s] = add(j, 0);
      if (j < k) onFill[s] = add(j, 1);
    } else if (r < clue[j]) onFill[s] = add(j, r + 1);
    else onEmpty[s] = add(j + 1, 0);
  }
  const accept = new Uint8Array(S);
  accept[add(k, 0)] = 1;
  if (k > 0) accept[add(k - 1, clue[k - 1])] = 1;
  return { S, onEmpty, onFill, accept, start: add(0, 0) };
}

const automatonCache = new Map();
function automatonFor(clue) {
  const key = clue.join(',');
  let a = automatonCache.get(key);
  if (!a) {
    a = buildAutomaton(clue);
    automatonCache.set(key, a);
  }
  return a;
}

const alpha = new Float64Array((MAXL + 1) * 160);
const beta = new Float64Array((MAXL + 1) * 160);
const activeBuf = new Int32Array((MAXL + 1) * 160);
const activeCount = new Int32Array(MAXL + 1);
const seenMark = new Int32Array(160);
let seenStamp = 0;

// Posterior marginals for one line given incoming fill probabilities p; null if impossible.
function lineMarginals(p, clue, out) {
  const L = p.length;
  const { S, onEmpty, onFill, accept, start } = automatonFor(clue);
  alpha.fill(0, 0, (L + 1) * S);
  beta.fill(0, 0, (L + 1) * S);
  alpha[start] = 1;
  activeBuf[0] = start;
  activeCount[0] = 1;
  for (let i = 0; i < L; i++) {
    const base = i * S;
    const next = (i + 1) * S;
    const actBase = i * 160;
    const nextActBase = (i + 1) * 160;
    let sum = 0;
    let nextCount = 0;
    seenStamp++;
    for (let a = 0; a < activeCount[i]; a++) {
      const s = activeBuf[actBase + a];
      const av = alpha[base + s];
      if (!av) continue;
      if (onEmpty[s] >= 0) {
        const ns = onEmpty[s];
        if (alpha[next + ns] === 0 && seenMark[ns] !== seenStamp) {
          seenMark[ns] = seenStamp;
          activeBuf[nextActBase + nextCount++] = ns;
        }
        alpha[next + ns] += av * (1 - p[i]);
      }
      if (onFill[s] >= 0) {
        const ns = onFill[s];
        if (alpha[next + ns] === 0 && seenMark[ns] !== seenStamp) {
          seenMark[ns] = seenStamp;
          activeBuf[nextActBase + nextCount++] = ns;
        }
        alpha[next + ns] += av * p[i];
      }
    }
    activeCount[i + 1] = nextCount;
    for (let a = 0; a < nextCount; a++) sum += alpha[next + activeBuf[nextActBase + a]];
    if (sum === 0) return false;
    for (let a = 0; a < nextCount; a++) alpha[next + activeBuf[nextActBase + a]] /= sum;
  }
  for (let s = 0; s < S; s++) beta[L * S + s] = accept[s];
  for (let i = L - 1; i >= 0; i--) {
    const base = i * S;
    const next = (i + 1) * S;
    let sum = 0;
    for (let s = 0; s < S; s++) {
      let v = 0;
      if (onEmpty[s] >= 0) v += (1 - p[i]) * beta[next + onEmpty[s]];
      if (onFill[s] >= 0) v += p[i] * beta[next + onFill[s]];
      beta[base + s] = v;
      sum += v;
    }
    if (sum === 0) return false;
    for (let s = 0; s < S; s++) beta[base + s] /= sum;
  }
  for (let i = 0; i < L; i++) {
    const base = i * S;
    const next = (i + 1) * S;
    const actBase = i * 160;
    let f = 0;
    let e = 0;
    for (let a = 0; a < activeCount[i]; a++) {
      const s = activeBuf[actBase + a];
      const av = alpha[base + s];
      if (!av) continue;
      if (onFill[s] >= 0) f += av * p[i] * beta[next + onFill[s]];
      if (onEmpty[s] >= 0) e += av * (1 - p[i]) * beta[next + onEmpty[s]];
    }
    out[i] = f + e === 0 ? 0.5 : f / (f + e);
  }
  return true;
}

const sigmoid = (x) => 1 / (1 + Math.exp(-x));
const clampP = (p) => Math.min(1 - 1e-12, Math.max(1e-12, p));
const logit = (p) => Math.log(clampP(p) / (1 - clampP(p)));

// Run BP sweeps with warm-started messages in `bp` ({R, C}); returns beliefs or null.
function runBP(puzzle, grid, bp, maxSweeps) {
  const { width: W, height: H, rows, cols } = puzzle;
  const { R, C } = bp;
  const p = new Float64Array(Math.max(W, H));
  const m = new Float64Array(Math.max(W, H));
  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let maxDelta = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const idx = y * W + x;
        p[x] = grid[idx] === FILLED ? 1 : grid[idx] === EMPTY ? 0 : sigmoid(C[idx]);
      }
      workLeft -= 3;
      if (workLeft <= 0) {
        workOut = true;
        break;
      }
      if (!lineMarginals(p.subarray(0, W), rows[y], m)) return null;
      for (let x = 0; x < W; x++) {
        const idx = y * W + x;
        if (grid[idx] !== UNKNOWN) continue;
        const nl = logit(m[x]) - C[idx];
        const v = R[idx] + 0.65 * (nl - R[idx]);
        maxDelta = Math.max(maxDelta, Math.abs(v - R[idx]));
        R[idx] = Math.max(-30, Math.min(30, v));
      }
    }
    if (workOut) break;
    for (let x = 0; x < W; x++) {
      for (let y = 0; y < H; y++) {
        const idx = y * W + x;
        p[y] = grid[idx] === FILLED ? 1 : grid[idx] === EMPTY ? 0 : sigmoid(R[idx]);
      }
      workLeft -= 3;
      if (workLeft <= 0) {
        workOut = true;
        break;
      }
      if (!lineMarginals(p.subarray(0, H), cols[x], m)) return null;
      for (let y = 0; y < H; y++) {
        const idx = y * W + x;
        if (grid[idx] !== UNKNOWN) continue;
        const nl = logit(m[y]) - R[idx];
        const v = C[idx] + 0.65 * (nl - C[idx]);
        maxDelta = Math.max(maxDelta, Math.abs(v - C[idx]));
        C[idx] = Math.max(-30, Math.min(30, v));
      }
    }
    if (maxDelta < 0.08) break;
  }
  const belief = new Float64Array(grid.length);
  for (let i = 0; i < grid.length; i++) {
    belief[i] = grid[i] === FILLED ? 1 : grid[i] === EMPTY ? 0 : sigmoid(R[i] + C[i]);
  }
  return belief;
}

// First unknown cell of the line with the fewest unknown cells (exact endgame branching).
function tightestCell(puzzle, grid) {
  const { width: W, height: H } = puzzle;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return best;
}

// BP-guided deterministic DFS: branch on batches of the most confident unknown cells,
// each batch cell individually backtrackable; exact branching in the endgame.
function search(puzzle, grid, decisions, bp, seedCell = -1, alreadyPropagated = false) {
  if (!alreadyPropagated) {
    const status = propagate(puzzle, grid, seedCell);
    if (status === 'solved') return grid;
    if (status === 'contradiction' || workOut) return null;
  }
  const unknownCount = countUnknown(grid);
  if (unknownCount <= 80) {
    const cell = tightestCell(puzzle, grid);
    if (cell < 0) return verify(puzzle, grid) ? grid : null;
    const trials = [];
    for (const value of [FILLED, EMPTY]) {
      const g = grid.slice();
      g[cell] = value;
      const st = propagate(puzzle, g, cell);
      if (st === 'solved') return g;
      trials.push({ value, grid: g, status: st, unknown: st === 'contradiction' ? Infinity : countUnknown(g) });
      if (workOut) return null;
    }
    trials.sort((a, b) => a.unknown - b.unknown);
    for (const t of trials) {
      if (t.status === 'contradiction') continue;
      const found = search(puzzle, t.grid, null, bp, -1, true);
      if (found) return found;
      if (workOut) return null;
    }
    return null;
  }
  if (!decisions || decisions.length === 0) {
    const belief = runBP(puzzle, grid, bp, 9);
    if (!belief || workOut) return null;
    const unknownCells = [];
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] === UNKNOWN) unknownCells.push([Math.abs(belief[i] - 0.5), i, belief[i] > 0.5 ? FILLED : EMPTY]);
    }
    if (unknownCells.length === 0) return verify(puzzle, grid) ? grid : null;
    unknownCells.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    const confident = unknownCells.filter(([conf]) => conf >= 0.45);
    const batchSize = Math.min(600, Math.max(32, Math.floor(unknownCells.length / 3)));
    const picked = confident.length >= 32 ? confident.slice(0, batchSize) : unknownCells.slice(0, batchSize);
    decisions = picked.map(([, cell, pref]) => ({ cell, pref }));
  }
  let rest = decisions;
  while (rest.length > 0 && grid[rest[0].cell] !== UNKNOWN) rest = rest.slice(1);
  if (rest.length === 0) return search(puzzle, grid, null, bp, -1, true);
  const [first, ...tail] = rest;
  for (const value of [first.pref, first.pref === FILLED ? EMPTY : FILLED]) {
    const g = grid.slice();
    g[first.cell] = value;
    const bpCopy = { R: bp.R.slice(), C: bp.C.slice() };
    const found = search(puzzle, g, tail, bpCopy, first.cell);
    if (found) return found;
    if (workOut) return null;
  }
  return null;
}

function solvePuzzle(puzzle, budget) {
  workLeft = budget;
  workOut = false;
  const grid = new Int8Array(puzzle.width * puzzle.height);
  const bp = { R: new Float64Array(grid.length), C: new Float64Array(grid.length) };
  const found = search(puzzle, grid, null, bp);
  if (found) return { grid: found, used: budget - workLeft };
  const searchUsed = budget - workLeft;
  const partial = new Int8Array(puzzle.width * puzzle.height);
  workLeft = Math.max(workLeft, 20000);
  workOut = false;
  propagate(puzzle, partial);
  return { grid: partial, used: searchUsed + (20000 - workLeft) };
}

function gridText(puzzle, grid) {
  const out = [];
  for (let y = 0; y < puzzle.height; y++) {
    let row = '';
    for (let x = 0; x < puzzle.width; x++) row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

const ids = readdirSync(INPUT_DIR).sort();
const puzzles = ids.map((id) => parsePuzzle(readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8')));
// Shared deterministic budget split by puzzle size (larger puzzles get more), calibrated so
// the worst case stays well inside the 60-second wall.
const TOTAL_BUDGET = 500000;
let remainingBudget = TOTAL_BUDGET;
ids.forEach((id, i) => {
  const remainingAfter = ids.length - i - 1;
  const budget = Math.min(remainingBudget, Math.max(60000, remainingBudget - 45000 * remainingAfter));
  const { grid, used } = solvePuzzle(puzzles[i], budget);
  remainingBudget -= used;
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), gridText(puzzles[i], grid));
});
