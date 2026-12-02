import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { readArtworkPng } from "/Users/admin/Code/Game/other/game-assets-erp4/games/bead-bus2/src/server/index.ts";
const sh = process.env.SHARED_DIR!;
const m: any = await import(sh + "/index.ts");
const { beadCounts, DEFAULT_LAYOUT, deriveFleet, drawTarget, harden, l2, resolveSpec, STREAMS, specPreset } = m;
const [file, size, cands] = process.argv.slice(2);
const read: any = readArtworkPng(new Uint8Array(readFileSync("/Users/admin/Code/Game/other/game-assets-erp4/games/bead-bus2/docs/research/assets/prompt-tuning/testset-v3/" + file)));
const grid = read.grid;
const spec = resolveSpec(specPreset("regular"), size);
const fleet = deriveFleet(beadCounts(grid.rows), spec.seatCap);
const target = drawTarget(spec.difficulty, 1n);
for (let i = 0; i < Number(cands); i++) {
  const candidate = STREAMS.candidate(1n, i);
  const c0 = process.cpuUsage(); const t0 = performance.now();
  const r = harden({ grid, fleet, spec, model: l2, target, layout: DEFAULT_LAYOUT, candidate, limits: { evaluations: 40 } });
  const c = process.cpuUsage(c0); 
  const h = createHash("sha256").update(JSON.stringify(r, (_, v) => typeof v === "bigint" ? String(v) : v)).digest("hex").slice(0, 12);
  console.log(process.env.EXP_MODE ?? "base", process.env.EXP_R ?? "", file, "cand", i, r.status, "evals", r.evaluations, "cpu_ms/eval", ((c.user + c.system) / 1000 / r.evaluations).toFixed(1), "hash", h);
}
