import { readFileSync } from "node:fs";
import { readArtworkPng } from "/Users/admin/Code/Game/other/game-assets-erp4/games/bead-bus2/src/server/index.ts";
import { Board, beadCounts, DEFAULT_LAYOUT, deriveFleet, drawTarget, harden, l2, preciseReadings, resolveSpec, STREAMS, specPreset } from "/Users/admin/Code/Game/other/game-assets-erp4/games/bead-bus2/src/shared/index.ts";
const [file, size, cands] = process.argv.slice(2);
const read = readArtworkPng(new Uint8Array(readFileSync("/Users/admin/Code/Game/other/game-assets-erp4/games/bead-bus2/docs/research/assets/prompt-tuning/testset-v3/" + file)));
if (!("grid" in read)) throw new Error("bad");
const grid = read.grid;
const spec = resolveSpec(specPreset("regular"), size as any);
const fleet = deriveFleet(beadCounts(grid.rows), spec.seatCap);
const target = drawTarget(spec.difficulty, 1n);
for (let i = 0; i < Number(cands); i++) {
  const candidate = STREAMS.candidate(1n, i);
  const t0 = performance.now();
  const r = harden({ grid, fleet, spec, model: l2, target, layout: DEFAULT_LAYOUT, candidate, limits: { evaluations: 40 } });
  console.log(file, "cand", i, r.status, "evals", r.evaluations, "ms/eval", ((performance.now()-t0)/r.evaluations).toFixed(1));
  if (r.status === "BUILT" && process.env.PRECISE && i===0) {
    const board = Board.of({ ...grid, columns: r.columns });
    const t1 = performance.now();
    const p = preciseReadings(board, { model: l2, witness: r.witness, seed: 1, candidate });
    console.log("precise ms", (performance.now()-t1).toFixed(0), p.status);
  }
}
