// Prototype of L1/L2/L3 players for cost & spread estimates (not product code).
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
const [repo, mode, ...pngs] = process.argv.slice(2);
const R = `${repo}/games/bead-bus2/src`;
const S = await import(`${R}/shared/index.ts`);
const { readArtworkPng } = await import(`${R}/server/art/artwork-file.ts`);
const { Arena } = await import(`${R}/shared/solver/arena.ts`);
const G2 = Number(process.env.G2 ?? 64), G3 = Number(process.env.G3 ?? 8), B3 = Number(process.env.B3 ?? 32);
const TAU = Number(process.env.TAU ?? 0.5), LAMBDA = Number(process.env.LAMBDA ?? 1), DEPTH = Number(process.env.DEPTH ?? 2);
const W = 100;
function level(png, harden) {
  const grid = readArtworkPng(new Uint8Array(readFileSync(png))).grid;
  const size = S.sizeOf(grid.width, grid.height);
  const fleet = S.deriveFleet(S.beadCounts(grid.rows), size.seatCap);
  let columns;
  if (harden) {
    const spec = S.resolveSpec(S.specPreset(harden), size.key);
    const targets = S.drawTargets(spec, 1n);
    const h = S.harden({ grid, fleet, spec, targets, candidate: S.STREAMS.candidate(1n, 0), limits: { evaluations: 120 } });
    if (h.status !== "BUILT") return null;
    columns = h.columns;
  } else columns = S.buildBase({ layout: "peel_round_robin", grid, fleet, columns: size.columns, candidate: S.STREAMS.candidate(1n, 0), start: 0 }).columns;
  const geo = new S.Geometry(grid.width, grid.height, grid.rows);
  return { board: new S.Board(geo, columns), cars: fleet.length, beads: grid.rows.join("").replace(/\./g, "").length, size: size.key };
}
function l2(core, meanSeats, games, seed) {
  const Wd = core.width, K = core.columns;
  const a1 = new Arena(core, 1), a2 = new Arena(core, 1);
  const cache = new Map();
  const total = core.unlockedBeads(core.initial(), 0);
  const val = (buf, off) => {
    if (core.isWin(buf, off)) return W;
    const locked = total - core.unlockedBeads(buf, off);
    return locked / meanSeats + LAMBDA * (5 - core.waitingCount(buf, off));
  };
  let expandsCold = 0;
  const policy = (s) => {
    const key = Buffer.from(s).toString("latin1");
    let p = cache.get(key);
    if (p) return p;
    const n = a1.expand(s, 0, 0, false); expandsCold++;
    const cols = [], q = [], kids = [];
    for (let i = 0; i < n; i++) {
      const c = a1.order[i];
      const child = a1.buf.slice(a1.offset(0, c), a1.offset(0, c) + Wd);
      let v;
      if (core.isWin(child, 0)) v = W;
      else if (DEPTH === 1) v = val(child, 0);
      else {
        const m = a2.expand(child, 0, 0, false); expandsCold++;
        if (m === 0) v = -W;
        else { v = -Infinity; for (let j = 0; j < m; j++) { const d = a2.order[j]; v = Math.max(v, val(a2.buf, a2.offset(0, d))); } }
      }
      cols.push(c); q.push(v); kids.push(child);
    }
    const mx = Math.max(...q); const w = q.map((x) => Math.exp((x - mx) / TAU)); const z = w.reduce((a, b) => a + b, 0);
    p = { kids, pr: w.map((x) => x / z) };
    cache.set(key, p);
    return p;
  };
  let wins = 0, visits = 0;
  for (let g = 0; g < games; g++) {
    const rng = new S.Mulberry32(seed * 7919 + g);
    let s = core.initial();
    for (;;) {
      if (core.isWin(s, 0)) { wins++; break; }
      const p = policy(s); visits++;
      if (p.kids.length === 0) break;
      let u = rng.next() / 4294967296, i = 0;
      while (i < p.pr.length - 1 && u >= p.pr[i]) { u -= p.pr[i]; i++; }
      s = p.kids[i];
    }
  }
  return { win: wins / games, distinct: cache.size, visits, expandsCold };
}
// L3: flat MCTS (root UCB1) with determinized greedy rollouts; omni=true uses the true board (info-gap twin).
function l3(board, games, budget, seed, omni) {
  const scratch = new S.Board(board.geometry, board.columns);
  // own copies of car arrays to overwrite per determinization
  const colorArr = board.carColor.map((a) => Uint8Array.from(a)); const seatArr = board.carSeats.map((a) => Uint8Array.from(a));
  Object.defineProperty(scratch, "carColor", { value: colorArr }); Object.defineProperty(scratch, "carSeats", { value: seatArr });
  const truth = S.coreFor(board), sim = S.coreFor(scratch);
  const K = truth.columns, Wd = truth.width;
  const root = new Arena(truth, 1), ro = new Arena(sim, 1);
  let wins = 0, rolloutSteps = 0;
  for (let g = 0; g < games; g++) {
    const rng = new S.Mulberry32(seed * 104729 + g);
    let s = truth.initial();
    for (;;) {
      if (truth.isWin(s, 0)) { wins++; break; }
      const n = root.expand(s, 0, 0, false);
      if (n === 0) break;
      const kids = []; for (let i = 0; i < n; i++) { const c = root.order[i]; kids.push(root.buf.slice(root.offset(0, c), root.offset(0, c) + Wd)); }
      if (n === 1) { s = kids[0]; continue; }
      // hidden pool = cars at position >= 2
      const hid = [];
      for (let k = 0; k < K; k++) { const p = truth.pointer(s, 0, k); for (let i = p + 2; i < board.carColor[k].length; i++) hid.push([k, i]); }
      const N = new Float64Array(n), Wn = new Float64Array(n);
      for (let b = 0; b < budget; b++) {
        let a = -1, best = -1;
        for (let i = 0; i < n; i++) { const u = N[i] === 0 ? 1e9 + rng.next() : Wn[i] / N[i] + 1.0 * Math.sqrt(Math.log(b + 1) / N[i]); if (u > best) { best = u; a = i; } }
        // determinize
        for (let k = 0; k < K; k++) { colorArr[k].set(board.carColor[k]); seatArr[k].set(board.carSeats[k]); }
        if (!omni) for (let i = hid.length - 1; i > 0; i--) { const j = rng.below(i + 1); const [k1, i1] = hid[i], [k2, i2] = hid[j];
          const c = colorArr[k1][i1], t = seatArr[k1][i1]; colorArr[k1][i1] = colorArr[k2][i2]; seatArr[k1][i1] = seatArr[k2][i2]; colorArr[k2][i2] = c; seatArr[k2][i2] = t; }
        let x = kids[a], r = 0;
        for (;;) { if (sim.isWin(x, 0)) { r = 1; break; } const m = ro.expand(x, 0, 0, true); rolloutSteps++; if (m === 0) break;
          const top = ro.locks[ro.order[0]]; let t = 1; while (t < m && ro.locks[ro.order[t]] === top) t++; const c = ro.order[rng.below(t)];
          x = ro.buf.slice(ro.offset(0, c), ro.offset(0, c) + Wd); }
        N[a]++; Wn[a] += r;
      }
      let a = 0; for (let i = 1; i < n; i++) if (Wn[i] / N[i] > Wn[a] / N[a]) a = i;
      s = kids[a];
    }
  }
  return { win: wins / games, rolloutSteps };
}
for (const png of pngs) {
  const L = level(png, mode === "base" ? null : mode);
  if (!L) { console.log(png, "harden failed"); continue; }
  const core = S.coreFor(L.board);
  const g1 = S.greedyWin(core, 2_000_000);
  let t = performance.now(); const r2 = l2(core, L.beads / L.cars, G2, 1); const t2 = performance.now() - t;
  t = performance.now(); const r2b = l2(core, L.beads / L.cars, G2, 2); const t2b = performance.now() - t;
  const out = { lvl: png.split("/").pop(), mode, cars: L.cars, l1: g1.status === "KNOWN" ? +g1.value.toFixed(3) : null,
    l2: r2.win, l2b: r2b.win, l2ms: +t2.toFixed(0), msPerGame: +(t2 / G2).toFixed(2), distinctPerVisit: +(r2.distinct / r2.visits).toFixed(2) };
  if (G3 > 0) { t = performance.now(); const r3 = l3(L.board, G3, B3, 1, false); out.l3 = r3.win; out.l3ms = +(performance.now() - t).toFixed(0);
    t = performance.now(); const r3o = l3(L.board, G3, B3, 1, true); out.l3omni = r3o.win; out.l3oms = +(performance.now() - t).toFixed(0); }
  console.log(JSON.stringify(out));
}
