// Split the quick-reading cost of a level into dock pressure (per D) and the winning-line walk (safe/critical/decisions).
// Usage: node prof.ts <unit.json> -> prints JSON lines for base and final level of every built candidate.
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
const R = "/Users/admin/Code/Game/other/game-assets-erp4/games/bead-bus2/src";
const { admitLevel } = await import(`${R}/server/make/admit.ts`);
const shared = await import(`${R}/shared/index.ts`);
const { quickReadings } = await import(`${R}/shared/solver/readings.ts`);
const { coreFor, replay, solve } = await import(`${R}/shared/solver/solve.ts`);
const { Board } = await import(`${R}/shared/rules/board.ts`);
const { buildBase } = await import(`${R}/shared/layouts/build.ts`);
const u = JSON.parse(readFileSync(process.argv[2], "utf8"));
const preset = shared.specPreset(u.presetKey);
const spec = { ...preset, structure: { ...preset.structure, layout: u.layout } };
const root = BigInt(u.seed);
const adm = admitLevel(new Uint8Array(readFileSync(u.png)), spec, root);
const a = adm.admission;
const grid = { width: a.artwork.width, height: a.artwork.height, rows: a.artwork.rows };
const toCols = (cols) => cols.map((c) => c.map(([color, seats]) => ({ color, seats })));
const BUDGET = 20000;
function profile(columns, witness) {
  const board = Board.of({ ...grid, columns });
  let t = performance.now();
  const q = quickReadings(board, { witness });
  const totalMs = performance.now() - t;
  const perD = [];
  for (let D = 1; D <= 5; D++) {
    const core = coreFor(board, D);
    t = performance.now();
    if (replay(core, witness).won) { perD.push({ D, status: "WITNESS", ms: performance.now() - t, nodes: 0 }); break; }
    const r = solve(core, { nodeBudget: BUDGET });
    perD.push({ D, status: r.status, ms: performance.now() - t, nodes: r.nodes });
    if (r.status !== "UNSOLVABLE") break;
  }
  const dockMs = perD.reduce((s, x) => s + x.ms, 0);
  return { totalMs, dockMs, lineMs: totalMs - dockMs, nodes: q.nodes, status: q.status,
    readings: q.status === "SOLVED" ? q.readings : null, perD };
}
for (const c of u.candidates) {
  if (c.status !== "BUILT") continue;
  const base = buildBase({ layout: a.resolved.layout, grid, fleet: a.fleet, columns: a.resolved.columns,
    candidate: shared.STREAMS.candidate(root, c.index), start: c.start });
  const fb = Board.of({ ...grid, columns: toCols(c.final_columns) });
  const w = solve(coreFor(fb), { nodeBudget: 200000 });
  const out = { png: u.png, layout: u.layout, seed: u.seed, index: c.index, cars: a.fleet.length, columns: a.resolved.columns,
    base: profile(base.columns, base.witness),
    final: w.status === "SOLVED" ? profile(toCols(c.final_columns), w.witness) : { status: `witness ${w.status}` } };
  console.log(JSON.stringify(out));
}
