// Build the best Rubik's Cube solver — a two-phase (Kociemba-style) solver
// written from the algorithm: cubie model, coordinate move tables and BFS
// pruning tables generated at startup, IDA* searches in both phases, and an
// outer loop that tries many phase-1 endpoints to shorten the total.
// All search budgets are deterministic work counters (nodes), never the
// clock, so two runs on the same set write byte-identical outputs.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cubie model. Corners: URF UFL ULB UBR DFR DLF DBL DRB (0..7).
// Edges: UR UF UL UB DR DF DL DB FR FL BL BR (0..11). A state is cp/co/ep/eo.
// A move is face * 3 + power (0 quarter, 1 half, 2 counter-quarter), faces in
// the order U R F D L B. The six basic quarter turns, as cubie permutations
// and orientation deltas (the standard cubie definitions of the 3x3x3 cube):
// ---------------------------------------------------------------------------
const BASIC_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const BASIC_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BASIC_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Full 18-move cubie tables, composed from the basic turns.
const MCP = [];
const MCO = [];
const MEP = [];
const MEO = [];
for (let f = 0; f < 6; f++) {
  let cp = [0, 1, 2, 3, 4, 5, 6, 7];
  let co = [0, 0, 0, 0, 0, 0, 0, 0];
  let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  let eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let p = 0; p < 3; p++) {
    const ncp = new Array(8);
    const nco = new Array(8);
    const nep = new Array(12);
    const neo = new Array(12);
    for (let i = 0; i < 8; i++) {
      const s = BASIC_CP[f][i];
      ncp[i] = cp[s];
      nco[i] = (co[s] + BASIC_CO[f][i]) % 3;
    }
    for (let i = 0; i < 12; i++) {
      const s = BASIC_EP[f][i];
      nep[i] = ep[s];
      neo[i] = eo[s] ^ BASIC_EO[f][i];
    }
    cp = ncp; co = nco; ep = nep; eo = neo;
    MCP.push(cp); MCO.push(co); MEP.push(ep); MEO.push(eo);
  }
}

// Apply move m to plain cubie arrays, returning new arrays.
function applyTo(cp, co, ep, eo, m) {
  const mcp = MCP[m], mco = MCO[m], mep = MEP[m], meo = MEO[m];
  const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
  for (let i = 0; i < 8; i++) { const s = mcp[i]; ncp[i] = cp[s]; nco[i] = (co[s] + mco[i]) % 3; }
  for (let i = 0; i < 12; i++) { const s = mep[i]; nep[i] = ep[s]; neo[i] = eo[s] ^ meo[i]; }
  return [ncp, nco, nep, neo];
}

// ---------------------------------------------------------------------------
// Facelet parsing. Facelet indices follow the published net: face offsets
// U=0, R=9, F=18, D=27, L=36, B=45, facelets numbered 1..9 row by row.
// Each corner/edge position lists its facelets starting with the U/D face
// (for middle-layer edges, the F/B face), and each cubie's colour string
// starts with its primary colour (U/D if it has one, else F/B).
// ---------------------------------------------------------------------------
const CORNER_FACELETS = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELETS = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLORS = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLORS = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function parseCube(s) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const fl = CORNER_FACELETS[i];
    const letters = [s[fl[0]], s[fl[1]], s[fl[2]]];
    let ori = 0;
    while (ori < 3 && letters[ori] !== 'U' && letters[ori] !== 'D') ori++;
    for (let j = 0; j < 8; j++) {
      const cc = CORNER_COLORS[j];
      if (letters[ori] === cc[0] && letters[(ori + 1) % 3] === cc[1] && letters[(ori + 2) % 3] === cc[2]) {
        cp[i] = j; co[i] = ori; break;
      }
    }
  }
  for (let i = 0; i < 12; i++) {
    const fl = EDGE_FACELETS[i];
    const a = s[fl[0]], b = s[fl[1]];
    for (let j = 0; j < 12; j++) {
      const ec = EDGE_COLORS[j];
      if (a === ec[0] && b === ec[1]) { ep[i] = j; eo[i] = 0; break; }
      if (a === ec[1] && b === ec[0]) { ep[i] = j; eo[i] = 1; break; }
    }
  }
  return { cp, co, ep, eo };
}

// ---------------------------------------------------------------------------
// Coordinates.
//   twist: corner orientation, 0..2186 (base 3 over the first 7 corners)
//   flip: edge orientation, 0..2047 (binary over the first 11 edges)
//   slice: positions of the 4 middle-layer edges, 0..494 (binomial rank)
//   cornerPerm / udEdgePerm: factorial rank of an 8-permutation, 0..40319
//   slicePerm: factorial rank of the 4 slice edges in place, 0..23
// ---------------------------------------------------------------------------
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM.push([]);
  for (let k = 0; k <= 12; k++) {
    BINOM[n].push(k === 0 ? 1 : n === 0 ? 0 : BINOM[n - 1][k - 1] + BINOM[n - 1][k]);
  }
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

function getTwist(co) { let v = 0; for (let i = 0; i < 7; i++) v = v * 3 + co[i]; return v; }
function setTwist(t) {
  const co = new Array(8);
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; sum += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function getFlip(eo) { let v = 0; for (let i = 0; i < 11; i++) v = v * 2 + eo[i]; return v; }
function setFlip(f) {
  const eo = new Array(12);
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = f & 1; sum += eo[i]; f >>= 1; }
  eo[11] = sum & 1;
  return eo;
}
function getSlice(ep) {
  let rank = 0, k = 1;
  for (let pos = 0; pos < 12 && k <= 4; pos++) {
    if (ep[pos] >= 8) { rank += BINOM[pos][k]; k++; }
  }
  return rank;
}
function setSlice(rank) {
  const positions = [];
  let r = rank;
  for (let k = 4; k >= 1; k--) {
    let p = 11;
    while (BINOM[p][k] > r) p--;
    positions.push(p);
    r -= BINOM[p][k];
  }
  positions.reverse();
  const ep = new Array(12);
  const inSlice = new Array(12).fill(false);
  for (const p of positions) inSlice[p] = true;
  let sliceEdge = 8, otherEdge = 0;
  for (let pos = 0; pos < 12; pos++) ep[pos] = inSlice[pos] ? sliceEdge++ : otherEdge++;
  return ep;
}
function getPerm(p, n) {
  let rank = 0;
  for (let i = 0; i < n - 1; i++) {
    let cnt = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) cnt++;
    rank = rank * (n - i) + cnt;
  }
  return rank;
}
function setPerm(rank, n) {
  const digits = new Array(n);
  let r = rank;
  for (let i = n - 1; i >= 0; i--) { digits[i] = r % (n - i); r = (r / (n - i)) | 0; }
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) { p[i] = avail[digits[i]]; avail.splice(digits[i], 1); }
  return p;
}

// ---------------------------------------------------------------------------
// Coordinate move tables. ALL18 lists every move; G1 lists the ten moves of
// the phase-2 subgroup <U, D, R2, F2, L2, B2>. Tables are flat Int32Arrays
// indexed [coord * moveCount + moveSlot].
// ---------------------------------------------------------------------------
const ALL18 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
const G1 = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of each face

function buildCoordTables() {
  const twistMove = new Int32Array(2187 * 18);
  const flipMove = new Int32Array(2048 * 18);
  const sliceMove = new Int32Array(495 * 18);
  const id8 = [0, 1, 2, 3, 4, 5, 6, 7];
  const id12 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const zero8 = [0, 0, 0, 0, 0, 0, 0, 0];
  const zero12 = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let t = 0; t < 2187; t++) {
    const co = setTwist(t);
    for (let s = 0; s < 18; s++) {
      const r = applyTo(id8, co, id12, zero12, ALL18[s]);
      twistMove[t * 18 + s] = getTwist(r[1]);
    }
  }
  for (let f = 0; f < 2048; f++) {
    const eo = setFlip(f);
    for (let s = 0; s < 18; s++) {
      const r = applyTo(id8, zero8, id12, eo, ALL18[s]);
      flipMove[f * 18 + s] = getFlip(r[3]);
    }
  }
  for (let sl = 0; sl < 495; sl++) {
    const ep = setSlice(sl);
    for (let s = 0; s < 18; s++) {
      const r = applyTo(id8, zero8, ep, zero12, ALL18[s]);
      sliceMove[sl * 18 + s] = getSlice(r[2]);
    }
  }
  // Phase-2 permutation tables, over the ten G1 moves only.
  const cornerMove = new Int32Array(40320 * 10);
  const udEdgeMove = new Int32Array(40320 * 10);
  const slicePermMove = new Int32Array(24 * 10);
  for (let c = 0; c < 40320; c++) {
    const cp = setPerm(c, 8);
    for (let s = 0; s < 10; s++) {
      const mcp = MCP[G1[s]];
      const ncp = new Array(8);
      for (let i = 0; i < 8; i++) ncp[i] = cp[mcp[i]];
      cornerMove[c * 10 + s] = getPerm(ncp, 8);
    }
  }
  for (let c = 0; c < 40320; c++) {
    const ep8 = setPerm(c, 8);
    const ep = ep8.concat([8, 9, 10, 11]);
    for (let s = 0; s < 10; s++) {
      const mep = MEP[G1[s]];
      const nep = new Array(8);
      for (let i = 0; i < 8; i++) nep[i] = ep[mep[i]];
      udEdgeMove[c * 10 + s] = getPerm(nep, 8);
    }
  }
  for (let c = 0; c < 24; c++) {
    const sp = setPerm(c, 4);
    const ep = [0, 1, 2, 3, 4, 5, 6, 7, sp[0] + 8, sp[1] + 8, sp[2] + 8, sp[3] + 8];
    for (let s = 0; s < 10; s++) {
      const mep = MEP[G1[s]];
      const nep = new Array(4);
      for (let i = 0; i < 4; i++) nep[i] = ep[mep[8 + i]] - 8;
      slicePermMove[c * 10 + s] = getPerm(nep, 4);
    }
  }
  return { twistMove, flipMove, sliceMove, cornerMove, udEdgeMove, slicePermMove };
}

// Breadth-first distances from the goal pair (goalA, goalB) over a pair of
// coordinates; the result is an admissible heuristic for searches that must
// drive both coordinates home.
function buildPrune(sizeA, sizeB, moveA, moveB, moveCount, goalA, goalB) {
  const total = sizeA * sizeB;
  const dist = new Uint8Array(total).fill(255);
  const queue = new Int32Array(total);
  let qh = 0, qt = 0;
  const start = goalA * sizeB + goalB;
  dist[start] = 0;
  queue[qt++] = start;
  while (qh < qt) {
    const cur = queue[qh++];
    const a = (cur / sizeB) | 0;
    const b = cur - a * sizeB;
    const d = dist[cur] + 1;
    const aBase = a * moveCount, bBase = b * moveCount;
    for (let s = 0; s < moveCount; s++) {
      const nxt = moveA[aBase + s] * sizeB + moveB[bBase + s];
      if (dist[nxt] === 255) { dist[nxt] = d; queue[qt++] = nxt; }
    }
  }
  return dist;
}

// ---------------------------------------------------------------------------
// Searches. A shared work counter enforces deterministic budgets: a hard
// per-phase budget and a soft per-attempt limit, both in node counts.
// ---------------------------------------------------------------------------
const search = { nodes: 0, budget: 0, soft: 0 };
const BUDGET_HIT = { budget: true };
const SOFT_HIT = { soft: true };

function tick() {
  ++search.nodes;
  if (search.nodes > search.budget) throw BUDGET_HIT;
  if (search.soft > 0 && search.nodes > search.soft) throw SOFT_HIT;
}

// Enumerate phase-1 solutions of exactly `depth` moves (callbacks may stop
// the enumeration by returning false). Coordinates only; the caller replays
// the moves on the cubie state to reach the phase-2 start.
function enumPhase1(tw, fl, sl, depth, prevFace, path, len, T, cb) {
  tick();
  if (len === depth) {
    if (tw === 0 && fl === 0 && sl === 494) return cb(path, len);
    return true;
  }
  const rem = depth - len;
  const h = Math.max(
    T.pruneTS[tw * 495 + sl], T.pruneFS[fl * 495 + sl], T.pruneTF[tw * 2048 + fl]);
  if (h > rem) return true;
  for (let s = 0; s < 18; s++) {
    const m = ALL18[s];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && face === OPP[prevFace] && face < prevFace) continue;
    path[len] = m;
    const go = enumPhase1(
      T.twistMove[tw * 18 + s], T.flipMove[fl * 18 + s], T.sliceMove[sl * 18 + s],
      depth, face, path, len + 1, T, cb);
    if (!go) return false;
  }
  return true;
}

// IDA* over the phase-2 subgroup: shortest solution of at most maxDepth
// moves from the given phase-2 coordinates, or null.
function solvePhase2(cpC, epC, spC, maxDepth, T) {
  const path = new Int32Array(32);
  const lb = Math.max(T.pruneCS[cpC * 24 + spC], T.pruneES[epC * 24 + spC]);
  for (let bound = lb; bound <= maxDepth; bound++) {
    const found = dfsPhase2(cpC, epC, spC, bound, -1, path, 0, T);
    if (found) return Array.from(path.slice(0, bound));
  }
  return null;
}
function dfsPhase2(cpC, epC, spC, rem, prevFace, path, len, T) {
  tick();
  if (rem === 0) return cpC === 0 && epC === 0 && spC === 0;
  const h = Math.max(T.pruneCS[cpC * 24 + spC], T.pruneES[epC * 24 + spC]);
  if (h > rem) return false;
  for (let s = 0; s < 10; s++) {
    const m = G1[s];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && face === OPP[prevFace] && face < prevFace) continue;
    path[len] = m;
    if (dfsPhase2(
      T.cornerMove[cpC * 10 + s], T.udEdgeMove[epC * 10 + s], T.slicePermMove[spC * 10 + s],
      rem - 1, face, path, len + 1, T)) return true;
  }
  return false;
}

function phase2Coords(st) {
  const cpC = getPerm(st.cp, 8);
  const epC = getPerm(st.ep.slice(0, 8), 8);
  const spC = getPerm(st.ep.slice(8).map((x) => x - 8), 4);
  return [cpC, epC, spC];
}

function applyPath(st, path, len) {
  let { cp, co, ep, eo } = st;
  for (let i = 0; i < len; i++) {
    const r = applyTo(cp, co, ep, eo, path[i]);
    cp = r[0]; co = r[1]; ep = r[2]; eo = r[3];
  }
  return { cp, co, ep, eo };
}

// Merge adjacent same-face moves (quarter counts 1, half 2, counter 3);
// a combined count of 0 deletes the pair. Then normalize every maximal run
// over a pair of opposite faces: opposite turns commute, so the run equals
// its net quarter-turns on each of the two faces, at most two moves. Repeat
// until stable.
function cleanup(moves) {
  const out = moves.slice();
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i + 1 < out.length; i++) {
      const a = out[i], b = out[i + 1];
      if (((a / 3) | 0) === ((b / 3) | 0)) {
        const q = ((a % 3) + 1 + (b % 3) + 1) % 4;
        if (q === 0) out.splice(i, 2);
        else out.splice(i, 2, ((a / 3) | 0) * 3 + (q - 1));
        changed = true;
        break;
      }
    }
    if (changed) continue;
    for (let i = 0; i < out.length && !changed; i++) {
      const f = (out[i] / 3) | 0, g = OPP[f];
      let j = i;
      let qa = 0, qb = 0;
      while (j < out.length) {
        const mf = (out[j] / 3) | 0;
        if (mf === f) qa = (qa + (out[j] % 3) + 1) % 4;
        else if (mf === g) qb = (qb + (out[j] % 3) + 1) % 4;
        else break;
        j++;
      }
      if (j - i >= 3) {
        const seg = [];
        const firstIsF = ((out[i] / 3) | 0) === f;
        const emit = (face, q) => { if (q !== 0) seg.push(face * 3 + (q - 1)); };
        if (firstIsF) { emit(f, qa); emit(g, qb); } else { emit(g, qb); emit(f, qa); }
        if (seg.length < j - i) {
          out.splice(i, j - i, ...seg);
          changed = true;
        }
      }
      i = j - 1;
    }
  }
  return out;
}

// The inverse of a cubie state and of a move sequence.
function invertState(st) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[st.cp[i]] = i; co[st.cp[i]] = (3 - st.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[st.ep[i]] = i; eo[st.ep[i]] = st.eo[i]; }
  return { cp, co, ep, eo };
}
function invertMoves(moves) {
  const out = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    out.push(((moves[i] / 3) | 0) * 3 + (2 - (moves[i] % 3)));
  }
  return out;
}

const PER_CUBE_NODES = 30000000; // improvement budget per cube, in search nodes
const TARGET_LEN = 15;          // at or below this, a cube needs no more work

function solveState(st, T, improveBudget) {
  const tw0 = getTwist(st.co), fl0 = getFlip(st.eo), sl0 = getSlice(st.ep);
  if (tw0 === 0 && fl0 === 0 && sl0 === 494) {
    const [cpC, epC, spC] = phase2Coords(st);
    if (cpC === 0 && epC === 0 && spC === 0) return [];
  }
  const d1lb = Math.max(
    T.pruneTS[tw0 * 495 + sl0], T.pruneFS[fl0 * 495 + sl0], T.pruneTF[tw0 * 2048 + fl0]);
  let best = null;
  const path = new Int32Array(40);

  // Finish one phase-1 endpoint with a phase-2 search of at most maxDepth
  // moves, under a soft node cap; returns the phase-2 moves or null.
  const finish = (p, len, maxDepth, softCap) => {
    const st2 = applyPath(st, p, len);
    const [cpC, epC, spC] = phase2Coords(st2);
    search.soft = search.nodes + softCap;
    try {
      return solvePhase2(cpC, epC, spC, maxDepth, T);
    } catch (e) {
      if (e === SOFT_HIT) return null;
      throw e;
    } finally {
      search.soft = 0;
    }
  };

  // Phase A (protected): scan phase-1 depths upward from the heuristic
  // bound until an endpoint completes with a phase-2 finish. Always yields
  // a solution.
  search.nodes = 0;
  search.budget = 8000000;
  let d1true = -1;
  for (let d = d1lb; !best && d <= d1lb + 8; d++) {
    try {
      enumPhase1(tw0, fl0, sl0, d, -1, path, 0, T, (p, len) => {
        const sol2 = finish(p, len, 30, 3000000);
        if (sol2) {
          best = Array.from(p.slice(0, len)).concat(sol2);
          d1true = d;
          return false;
        }
        return true;
      });
    } catch (e) {
      if (e !== BUDGET_HIT) throw e;
    }
  }

  // Phase B (improvement): more endpoints at depths d1true..d1true+3, each
  // finished only if it can beat the incumbent, under one shared budget and
  // a soft node cap per phase-2 attempt.
  if (best && best.length > TARGET_LEN) {
    search.nodes = 0;
    search.budget = improveBudget;
    try {
      for (let d1 = d1true; d1 <= d1true + 4 && best.length > TARGET_LEN; d1++) {
        if (d1 >= best.length) break;
        let seen = 0;
        enumPhase1(tw0, fl0, sl0, d1, -1, path, 0, T, (p, len) => {
          if (++seen > 2000) return false;
          const st2 = applyPath(st, p, len);
          const [cpC, epC, spC] = phase2Coords(st2);
          const lb2 = Math.max(T.pruneCS[cpC * 24 + spC], T.pruneES[epC * 24 + spC]);
          if (len + lb2 >= best.length) return true;
          const sol2 = finish(p, len, best.length - len - 1, 600000);
          if (sol2) best = Array.from(p.slice(0, len)).concat(sol2);
          return best.length > TARGET_LEN;
        });
      }
    } catch (e) {
      if (e !== BUDGET_HIT) throw e;
    }
  }
  return best ? cleanup(best) : [];
}

// Solve one cube: the forward two-phase search, then — while the incumbent
// is still long — the same search on the inverse cube, whose solution
// inverts back to a (often quite different) solution of this cube.
function solveCube(st, T) {
  const fwd = solveState(st, T, PER_CUBE_NODES);
  if (fwd.length <= TARGET_LEN + 1) return fwd;
  const inv = solveState(invertState(st), T, PER_CUBE_NODES);
  if (inv.length === 0) return fwd;
  const invSol = cleanup(invertMoves(inv));
  return invSol.length < fwd.length ? invSol : fwd;
}

// ---------------------------------------------------------------------------
// Driver: read every instance, solve, write every answer.
// ---------------------------------------------------------------------------
const FACE_LETTERS = 'URFDLB';
const POWER_SUFFIX = ['', '2', "'"];
function moveName(m) { return FACE_LETTERS[(m / 3) | 0] + POWER_SUFFIX[m % 3]; }

function main() {
  const coord = buildCoordTables();
  const T = {
    ...coord,
    pruneTS: buildPrune(2187, 495, coord.twistMove, coord.sliceMove, 18, 0, 494),
    pruneFS: buildPrune(2048, 495, coord.flipMove, coord.sliceMove, 18, 0, 494),
    pruneTF: buildPrune(2187, 2048, coord.twistMove, coord.flipMove, 18, 0, 0),
    pruneCS: buildPrune(40320, 24, coord.cornerMove, coord.slicePermMove, 10, 0, 0),
    pruneES: buildPrune(40320, 24, coord.udEdgeMove, coord.slicePermMove, 10, 0, 0),
  };
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const st = parseCube(text);
    const moves = solveCube(st, T);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}

main();
