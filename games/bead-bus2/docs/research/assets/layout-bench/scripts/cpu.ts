// One harden run (candidate 0) under --cpu-prof for an inclusive-time breakdown. Usage: node --cpu-prof cpu.ts <png> <preset> <layout> <seed> <evals>
import { readFileSync } from "node:fs";
const R = "/Users/admin/Code/Game/other/game-assets-erp4/games/bead-bus2/src";
const shared = await import(`${R}/shared/index.ts`);
const { admitLevel } = await import(`${R}/server/make/admit.ts`);
const { buildCandidate } = await import(`${R}/server/search/tasks.ts`);
const [png, presetKey, layout, seed, evals] = process.argv.slice(2);
const p = shared.specPreset(presetKey);
const a = admitLevel(new Uint8Array(readFileSync(png)), { ...p, structure: { ...p.structure, layout } }, BigInt(seed)).admission;
const t = performance.now();
const r = buildCandidate({ grid: { width: a.artwork.width, height: a.artwork.height, rows: a.artwork.rows }, fleet: a.fleet,
  spec: a.resolved, targets: a.targets, candidate_seed: shared.STREAMS.candidate(BigInt(seed), 0).toString(), limits: { evaluations: Number(evals) } });
console.log(JSON.stringify({ ms: performance.now() - t, evaluations: r.evaluations, retractions: r.retractions, loss: r.loss?.loss }));
