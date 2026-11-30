// RS-05 one unit: (artwork, preset, layout, seed, candidates, evaluations, mode) -> the orchestrator's flow without the
// database or Jobs: build every candidate (buildCandidate = layout -> controlled hardening -> quick readings), measure as
// run.ts does (waves of 8, top-up), rank with pick.ts. Writes one JSON record.
//   mode "admit":  admitLevel (the real admission: R43 color floors, R44 N, targets) -> a rejection is recorded as is.
//   mode "direct": PNG -> grid as stored (no admission, N = the artwork's colors), spec resolved for the size, fleet by
//                  Smax, targets drawn from the seed -> for timing and hit rates on artworks the new floors reject.
// Usage: node unit.ts <repo> <png> <preset> <layout> <seed> <candidates> <evaluations> <mode> <out.json>
// (RS-05 ran it per artwork; analyze.py builds the tables.)
import { readFileSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

const [repo, png, presetKey, layout, seedStr, candStr, evalStr, mode, out] = process.argv.slice(2);
const R = `${repo}/games/bead-bus2/src`;
const shared = await import(`${R}/shared/index.ts`);
const { admitLevel } = await import(`${R}/server/make/admit.ts`);
const { readArtworkPng } = await import(`${R}/server/art/artwork-file.ts`);
const { buildCandidate, measureCandidate } = await import(`${R}/server/search/tasks.ts`);
const { buildResultOf, measureResultOf } = await import(`${R}/server/make/children.ts`);
const pick = await import(`${R}/server/make/pick.ts`);

const base = shared.specPreset(presetKey);
const spec = { ...base, structure: { ...base.structure, layout } };
const root = BigInt(seedStr);
const candidates = Number(candStr);
const evaluations = Number(evalStr);
const COUNT = 1;
const WAVE = 8;
const t0 = performance.now();

let grid;
let fleet;
let resolved;
let targets;
let admission = null;
if (mode === "admit") {
  const outcome = admitLevel(new Uint8Array(readFileSync(png)), spec, root);
  if (!outcome.ok) {
    writeFileSync(out, JSON.stringify({ png, presetKey, layout, seed: seedStr, mode, admit: { ok: false, code: outcome.code, detail: outcome.detail } }));
    process.exit(0);
  }
  const a = outcome.admission;
  grid = { width: a.artwork.width, height: a.artwork.height, rows: a.artwork.rows };
  fleet = a.fleet;
  resolved = a.resolved;
  targets = a.targets;
  admission = { n: a.n, source_colors: a.sourceColors, cars: a.fleet.length, targets: a.targets };
} else {
  const read = readArtworkPng(new Uint8Array(readFileSync(png)));
  if (!("grid" in read)) throw new Error(read.problems.join("; "));
  grid = read.grid;
  const size = shared.sizeOf(grid.width, grid.height).key;
  resolved = shared.resolveSpec(spec, size);
  fleet = shared.deriveFleet(shared.beadCounts(grid.rows), resolved.seatCap);
  targets = shared.drawTargets(resolved, root);
}
const candidateSeed = (i) => shared.STREAMS.candidate(root, i).toString();

const builds = [];
const records = [];
const measurements = new Map();
const measure = (indexes) => {
  for (const i of indexes) {
    const b = builds.find((x) => x.index === i);
    const s = performance.now();
    const m = measureResultOf(i, measureCandidate({ grid, columns: b.columns, witness: b.witness, seed: candidateSeed(i) }));
    const rec = records[i];
    rec.measure_ms = performance.now() - s;
    rec.measured = m;
    rec.violations_precise = pick.preciseViolations(m, resolved);
    rec.precise_loss = pick.preciseLoss(b, m, targets, resolved)?.loss ?? null;
    measurements.set(i, m);
  }
};
const hits = () => pick.rankCandidates(builds, measurements, targets, resolved).filter((r) => r.hit).length;
let stop = null;
for (let from = 0; from < candidates && stop === null; from += WAVE) {
  const wave = [];
  for (let i = from; i < Math.min(candidates, from + WAVE); i++) {
    const s = performance.now();
    const res = buildCandidate({ grid, fleet, spec: resolved, targets, candidate_seed: candidateSeed(i), limits: { evaluations } });
    const ms = performance.now() - s;
    const wire = buildResultOf(i, res);
    wave.push(wire);
    records[i] = {
      index: i, status: res.status, evaluations: res.evaluations, build_ms: ms, per_eval_ms: ms / res.evaluations,
      ...(res.status === "BUILT"
        ? { loss: res.loss.loss, reached: res.reached, readings: wire.readings, base_loss: res.baseLoss, starts: res.starts,
            retractions: res.retractions, accepted: res.trace.filter((t) => t.accepted && t.op !== "BASE").length,
            violations: [...res.constraints.violations] }
        : { detail: res.detail }),
    };
  }
  builds.push(...wave);
  measure(pick.waveMeasures(wave, pick.usableMeasurements(measurements, resolved), COUNT));
  if (hits() >= COUNT) stop = "HITS";
}
if (stop === null) {
  stop = "CANDIDATES_USED_UP";
  for (let next = pick.topUpMeasures(builds, measurements, COUNT, resolved); next.length > 0; next = pick.topUpMeasures(builds, measurements, COUNT, resolved)) measure(next);
}
const ranked = pick.rankCandidates(builds, measurements, targets, resolved);
const chosen = ranked[0] ?? null;
const built = builds.filter(pick.isBuilt);
const failCode = chosen !== null ? null
  : built.length === 0 ? (builds.every((b) => b.status === "READINGS_UNKNOWN") ? "BEAD_BUS2_READINGS_UNKNOWN" : "BEAD_BUS2_BASE_UNBUILDABLE")
  : "BEAD_BUS2_CONSTRAINT_UNMET";
writeFileSync(out, JSON.stringify({
  png, presetKey, layout, seed: seedStr, mode, evaluations_limit: evaluations, size: resolved.size,
  admit: mode === "admit" ? { ok: true, ...admission } : null,
  colors: new Set(grid.rows.join("").replaceAll(".", "")).size, cars: fleet.length, targets,
  candidates: records, stop,
  picked: chosen === null ? null : { index: chosen.build.index, hit: chosen.hit, loss: chosen.loss,
    readings_exact: chosen.measurement?.exact === true, measured: chosen.measurement },
  fail_code: failCode, total_ms: performance.now() - t0,
}));
