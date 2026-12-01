// One experiment unit: (artwork, layout strategy, root seed) -> admit, build N candidates, measure as the orchestrator does,
// pick the best one. Writes a JSON record. Usage: node unit.ts <png> <presetKey> <layout> <seed> <candidates> <evals> <out>
import { readFileSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
const R = "/Users/admin/Code/Game/other/game-assets-erp4/games/bead-bus2/src";
const shared = await import(`${R}/shared/index.ts`);
const { admitLevel } = await import(`${R}/server/make/admit.ts`);
const { buildCandidate, measureCandidate } = await import(`${R}/server/search/tasks.ts`);
const { buildResultOf, measureResultOf } = await import(`${R}/server/make/children.ts`);
const pick = await import(`${R}/server/make/pick.ts`);
const { buildBase } = await import(`${R}/shared/layouts/build.ts`);
const { quickReadings, blindAlong } = await import(`${R}/shared/solver/readings.ts`);
const { coreFor } = await import(`${R}/shared/solver/solve.ts`);
const { Board } = await import(`${R}/shared/rules/board.ts`);
const { lossOf } = await import(`${R}/shared/spec/loss.ts`);

const [png, presetKey, layout, seedStr, candStr, evalStr, out] = process.argv.slice(2);
const preset = shared.specPreset(presetKey);
const spec = { ...preset, structure: { ...preset.structure, layout } };
const root = BigInt(seedStr);
const candidates = Number(candStr);
const evaluations = Number(evalStr);
const COUNT = 1;

const t0 = performance.now();
const outcome = admitLevel(new Uint8Array(readFileSync(png)), spec, root);
const admitMs = performance.now() - t0;
if (!outcome.ok) {
  writeFileSync(out, JSON.stringify({ png, presetKey, layout, seed: seedStr, admit: { ok: false, code: outcome.code, detail: outcome.detail } }));
  process.exit(0);
}
const a = outcome.admission;
const grid = { width: a.artwork.width, height: a.artwork.height, rows: a.artwork.rows };
const candidateSeed = (i) => shared.STREAMS.candidate(root, i).toString();

const colStats = (columns) => {
  const perCol = columns.map((c) => new Set(c.map((car) => car.color)).size);
  const colsOf = new Map();
  const carsOf = new Map();
  columns.forEach((c, ci) => c.forEach((car) => {
    if (!colsOf.has(car.color)) colsOf.set(car.color, new Set());
    colsOf.get(car.color).add(ci);
    carsOf.set(car.color, (carsOf.get(car.color) ?? 0) + 1);
  }));
  const multi = [...carsOf.entries()].filter(([, n]) => n >= 2).map(([k]) => colsOf.get(k).size);
  return {
    lengths: columns.map((c) => c.length),
    colors_per_col_mean: perCol.reduce((s, v) => s + v, 0) / perCol.length,
    span_mean_multi: multi.length ? multi.reduce((s, v) => s + v, 0) / multi.length : null,
  };
};
const rd = (r) => ({ dock_pressure: r.dockPressure, safe_share: r.safeShare, critical: r.critical, decisions: r.decisions });

const records = [];
const builds = [];
for (let i = 0; i < candidates; i++) {
  const s = performance.now();
  const res = buildCandidate({ grid, fleet: a.fleet, spec: a.resolved, targets: a.targets, candidate_seed: candidateSeed(i), limits: { evaluations } });
  const ms = performance.now() - s;
  const wire = buildResultOf(i, res);
  builds.push(wire);
  const rec = { index: i, status: res.status, evaluations: res.evaluations, build_ms: ms };
  if (res.status !== "BUILT") { rec.detail = res.detail; rec.code = res.code ?? null; records.push(rec); continue; }
  // base level of the start the final level came from
  const base = buildBase({ layout: a.resolved.layout, grid, fleet: a.fleet, columns: a.resolved.columns, candidate: BigInt(candidateSeed(i)), start: res.start });
  const baseBoard = Board.of({ ...grid, columns: base.columns });
  const bq = quickReadings(baseBoard, { witness: base.witness });
  const baseReadings = bq.status === "SOLVED" ? rd(bq.readings) : null;
  const finalBoard = Board.of({ ...grid, columns: res.columns });
  Object.assign(rec, {
    start: res.start, starts: res.starts,
    base_blind: blindAlong(coreFor(baseBoard), base.witness),
    base_attempt: base.attempt,
    base_readings: baseReadings,
    base_loss: res.baseLoss,
    base_columns: base.columns.map((c) => c.map((car) => [car.color, car.seats])),
    base_struct: colStats(base.columns),
    final_columns: res.columns.map((c) => c.map((car) => [car.color, car.seats])),
    final_struct: colStats(res.columns),
    readings: rd(res.readings),
    final_blind_along_witness: blindAlong(coreFor(finalBoard), res.witness),
    loss: res.loss.loss, terms: res.loss.terms,
    reached: res.reached,
    retractions: res.retractions,
    accepted_steps: res.trace.filter((t) => t.accepted && t.op !== "BASE").length,
    accepted_ops: res.trace.filter((t) => t.accepted && t.op !== "BASE").map((t) => t.op),
    violations: [...res.constraints.violations],
    trace: res.trace.map((t) => [t.evaluation, t.start, t.op, t.accepted ? 1 : 0, t.reason, t.loss]),
  });
  records.push(rec);
}

// Measurement & pick, same order as run.ts (WAVE_SIZE 8 >= candidates -> one wave).
const measurements = new Map();
const measure = (idxs) => {
  for (const i of idxs) {
    const b = builds[i];
    const s = performance.now();
    const m = measureCandidate({ grid, columns: b.columns, witness: b.witness, seed: candidateSeed(i) });
    const ms = performance.now() - s;
    const wire = measureResultOf(i, m);
    measurements.set(i, wire);
    Object.assign(records[i], { measure_ms: ms, measured: wire, precise_loss: pick.preciseLoss(b, wire, a.targets, a.resolved) });
  }
};
measure(pick.waveMeasures(builds, 0, COUNT));
const hits = () => pick.rankCandidates(builds, measurements, a.targets, a.resolved).filter((r) => r.hit).length;
let stop = "HITS";
if (hits() < COUNT) {
  stop = "CANDIDATES_USED_UP";
  for (let next = pick.topUpMeasures(builds, measurements, COUNT); next.length > 0; next = pick.topUpMeasures(builds, measurements, COUNT)) measure(next);
}
const ranked = pick.rankCandidates(builds, measurements, a.targets, a.resolved);
const chosen = ranked[0] ?? null;
const failCode = chosen === null ? (builds.some(pick.isBuilt) ? "BEAD_BUS2_CONSTRAINT_UNMET" : "BEAD_BUS2_BASE_UNBUILDABLE") : null;

writeFileSync(out, JSON.stringify({
  png, presetKey, layout, seed: seedStr, size: a.size, evaluations_limit: evaluations,
  admit: { ok: true, ms: admitMs, n: a.n, n_range: a.nRange, source_colors: a.sourceColors, cars: a.fleet.length,
    columns: a.resolved.columns, seat_cap: a.resolved.seatCap, targets: a.targets, ceiling_dock: a.features.ceilingDock,
    unreachable: a.unreachable, fleet: a.fleet.map((c) => [c.color, c.seats]) },
  candidates: records,
  stop,
  picked: chosen === null ? null : { index: chosen.build.index, hit: chosen.hit, loss: chosen.loss,
    readings_exact: chosen.measurement?.exact === true, measured: chosen.measurement, violations: chosen.build.violations },
  fail_code: failCode,
  total_ms: performance.now() - t0,
}));
