// 难度模型基准（B2-0014 §3、§5）：直接调共享核心与服务端准入，不经 Job 与数据库。用法见同目录 README.md。
//
//   target  （默认）按目标出关：每张画 × 每个种子准入（取 N、抽目标点）→ 每个候选加难 → 精测（可选深测）。逐候选一行：
//           L2 胜率（快档、加测、精测）、到达与命中、耗时、策略缓存命中率、D* 见证重放通过率、撤回原因、起点结束原因。
//   natural  0014 §5 第 ①–② 步：每张画 × 种子 × 两种强度（只做基础关 / 目标点 0 跑满评估上限）得到加难轨迹，取终点加按
//           快档 p̂ 等距取的至多 4 个被接受状态做精测；`--grid` 另在这些状态上算 k ∈ {1, 2} × τ ∈ {0.5, 1, 2} 的 L2；
//           汇总按尺寸等权的加权分位数给出切档建议（第 ⑤ 步，17×18 不参与）。
// 输出：每行一个 JSON（`--out` 文件，默认标准输出），最后一行是汇总。
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { readArtworkPng } from "../../../../src/server/art/artwork-file.ts";
import { admitLevel } from "../../../../src/server/make/admit.ts";
import { measureCandidate } from "../../../../src/server/search/tasks.ts";
import {
  type AcceptedState,
  Board,
  buildBase,
  type CarSpec,
  coreFor,
  gameSeeds,
  type HardenBuilt,
  harden,
  lossOf,
  meanSeatsOf,
  PolicyCache,
  Player,
  type PlayerModel,
  type SpecInput,
  STREAMS,
  specPreset,
} from "../../../../src/shared/index.ts";

interface Options {
  mode: "target" | "natural";
  spec: SpecInput;
  seeds: bigint[];
  candidates: number;
  evaluations: number | null;
  grid: boolean;
  deep: boolean;
  out: string | null;
  pngs: string[];
}

function parse(argv: readonly string[]): Options {
  const o: Options = {
    mode: "target",
    spec: specPreset("regular"),
    seeds: [1n, 2n, 3n, 4n],
    candidates: 1,
    evaluations: null,
    grid: false,
    deep: false,
    out: null,
    pngs: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === "--mode") {
      const v = next();
      if (v !== "target" && v !== "natural") throw new Error(`--mode target|natural, got ${v}`);
      o.mode = v;
    } else if (a === "--spec") {
      const v = next();
      o.spec = v.endsWith(".json") ? (JSON.parse(readFileSync(v, "utf8")) as SpecInput) : specPreset(v);
    } else if (a === "--seeds") o.seeds = next().split(",").map(BigInt);
    else if (a === "--candidates") o.candidates = Number(next());
    else if (a === "--evaluations") o.evaluations = Number(next());
    else if (a === "--grid") o.grid = true;
    else if (a === "--deep") o.deep = true;
    else if (a === "--out") o.out = next();
    else if (a.startsWith("--")) throw new Error(`unknown option ${a}`);
    else o.pngs.push(a);
  }
  if (o.pngs.length === 0) throw new Error("give at least one PNG");
  return o;
}

const opts = parse(process.argv.slice(2));
if (opts.out !== null) writeFileSync(opts.out, "");
const emit = (row: object) => {
  const line = JSON.stringify(row);
  if (opts.out === null) console.log(line);
  else appendFileSync(opts.out, `${line}\n`);
};
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const name = (png: string) => png.split("/").pop() as string;
const limits = opts.evaluations === null ? {} : { evaluations: opts.evaluations };

/** 一个状态的精测（L1、L2 各 512 局、结构读数）；`grid` 时另算六组玩家模型的 L2。 */
function measure(grid: { width: number; height: number; rows: readonly string[] }, columns: CarSpec[][], witness: number[], candidate: bigint) {
  const t = performance.now();
  const m = measureCandidate({ grid, columns, witness, seed: candidate.toString(), deep: opts.deep });
  const ms = performance.now() - t;
  const p = m.precise;
  const row: Record<string, unknown> = { measure_ms: Math.round(ms), status: p.status };
  if (p.status === "SOLVED") {
    const r = p.readings;
    Object.assign(row, {
      l2: r3(r.l2.wins / r.l2.games),
      l1: r3(r.l1.wins / r.l1.games),
      p_greedy: r.pGreedy === null ? null : r3(r.pGreedy),
      fatal_share: r.fatalShare === null ? null : r3(r.fatalShare),
      trap_depth: r.trapDepth,
      trap_depth_max: r.trapDepthMax,
      dock_pressure: r.dockPressure,
      critical: r.critical,
      decisions: r.decisions,
      blind_steps: r.blindSteps,
      p_rand: r3(r.pRand),
      exact: p.exact,
    });
  }
  if (m.deep !== null) {
    const l3 = m.deep.l3.wins / m.deep.l3.perGame.length;
    Object.assign(row, { l3: r3(l3), info_gap: r3(m.deep.l3Full.wins / m.deep.l3Full.perGame.length - l3) });
  }
  if (opts.grid) {
    const board = Board.of({ ...grid, columns });
    const core = coreFor(board);
    const seeds = gameSeeds(candidate, "measure", 512);
    const out: Record<string, number> = {};
    for (const depth of [1, 2] as const)
      for (const tau of [0.5, 1, 2]) {
        const model: PlayerModel = { depth, tau, lambda: 1 };
        const g = new Player(core, new PolicyCache(model, meanSeatsOf(core))).play(seeds, 0, 512);
        out[`k${depth}_t${tau}`] = r3(g.wins / 512);
      }
    row.grid = out;
  }
  return row;
}

function hardenRow(h: HardenBuilt, ms: number) {
  const d = h.dockChecks;
  const checks = d.replayed + d.solved + d.infeasible + d.budget;
  return {
    quick: r3(h.quick.wins / h.quick.games),
    extra: h.extra === null ? null : r3(h.extra.wins / h.extra.games),
    reached: h.reached,
    quick_loss: r3(h.loss.loss),
    evaluations: h.evaluations,
    starts: h.starts,
    start_ends: h.startEnds,
    harden_ms: Math.round(ms),
    ms_per_evaluation: r3(ms / h.evaluations),
    cache_new_share: h.cache.visits === 0 ? null : r3(h.cache.misses / h.cache.visits),
    dock_replay_pass: checks === 0 ? null : r3(d.replayed / checks),
    dock_budget_retracts: d.budget,
    retractions: h.retractions,
    extra_tests: h.extraTests,
  };
}

const l2Samples: { size: string; l2: number }[] = [];
const totals = { rows: 0, reached: 0, hits: 0, reachedMissed: 0 };

for (const png of opts.pngs) {
  const bytes = new Uint8Array(readFileSync(png));
  const read = readArtworkPng(bytes);
  if ("problems" in read) {
    emit({ png: name(png), error: read.problems.join("；") });
    continue;
  }
  for (const root of opts.seeds) {
    const admitted = admitLevel(bytes, opts.spec, root);
    if (!admitted.ok) {
      emit({ png: name(png), seed: Number(root), error: `${admitted.code}: ${admitted.detail}` });
      continue;
    }
    const a = admitted.admission;
    const grid = { width: a.artwork.width, height: a.artwork.height, rows: a.artwork.rows };
    const base = { png: name(png), size: a.size, seed: Number(root), cars: a.fleet.length, colors: a.n };
    if (opts.mode === "target") {
      for (let i = 0; i < opts.candidates; i++) {
        const candidate = STREAMS.candidate(root, i);
        const t = performance.now();
        const h = harden({ grid, fleet: a.fleet, spec: a.resolved, targets: a.targets, candidate, limits });
        const ms = performance.now() - t;
        if (h.status !== "BUILT") {
          emit({ ...base, candidate: i, status: h.status, detail: h.detail });
          continue;
        }
        const m = measure(grid, h.columns, h.witness, candidate);
        const target = a.targets.l2_win_rate;
        const hit = typeof m.l2 === "number" && lossOf(m.l2, target, a.resolved).hit;
        totals.rows++;
        if (h.reached) totals.reached++;
        if (hit) totals.hits++;
        if (h.reached && !hit) totals.reachedMissed++;
        emit({ ...base, candidate: i, spec: a.resolved.key, target, ...hardenRow(h, ms), ...m, hit });
      }
      continue;
    }
    // natural：两种强度。
    const candidate = STREAMS.candidate(root, 0);
    const b = buildBase({ layout: a.resolved.layout, grid, fleet: a.fleet, columns: a.resolved.columns, candidate, start: 0 });
    if (b.ok) {
      const m = measure(grid, b.columns, b.witness, candidate);
      emit({ ...base, strength: "base", ...m });
      if (typeof m.l2 === "number") l2Samples.push({ size: a.size, l2: m.l2 });
    }
    const states: AcceptedState[] = [];
    const t = performance.now();
    const h = harden({
      grid,
      fleet: a.fleet,
      spec: a.resolved,
      targets: { l2_win_rate: 0 },
      candidate,
      limits,
      onAccept: (s) => states.push(s),
    });
    const ms = performance.now() - t;
    if (h.status !== "BUILT" || states.length === 0) {
      emit({ ...base, strength: "full", status: h.status });
      continue;
    }
    const last = states[states.length - 1] as AcceptedState;
    const rest = states.slice(0, -1).sort((x, y) => x.wins / x.games - y.wins / y.games);
    const picks = [last];
    const k = Math.min(4, rest.length);
    for (let j = 0; j < k; j++) picks.push(rest[Math.round(((j + 0.5) * rest.length) / k - 0.5)] as AcceptedState);
    const trajectory = hardenRow(h, ms);
    for (const [j, s] of picks.entries()) {
      const m = measure(grid, s.columns, s.witness, candidate);
      emit({
        ...base,
        strength: "full",
        state: j === 0 ? "end" : `sample${j}`,
        evaluation: s.evaluation,
        start: s.start,
        quick: r3(s.wins / s.games),
        ...(j === 0 ? { trajectory } : {}),
        ...m,
      });
      if (typeof m.l2 === "number") l2Samples.push({ size: a.size, l2: m.l2 });
    }
  }
}

/** 加权分位数：每个尺寸的样本按 1 ÷ 该尺寸样本数加权（0014 §5 第 ⑤ 步）。 */
function weightedQuantile(samples: readonly { size: string; l2: number }[], q: number): number {
  const per = new Map<string, number>();
  for (const s of samples) per.set(s.size, (per.get(s.size) ?? 0) + 1);
  const sorted = [...samples].sort((x, y) => x.l2 - y.l2);
  const total = per.size;
  let acc = 0;
  for (const s of sorted) {
    acc += 1 / (per.get(s.size) as number) / total;
    if (acc >= q) return s.l2;
  }
  return (sorted[sorted.length - 1] as { l2: number }).l2;
}

/** 区间宽度不足 0.1 时向外扩到 0.1（夹在 [0, 1] 内，0014 §5 第 ⑤ 步）；颠倒的端点先排序。 */
function widen(a: number, b: number): [number, number] {
  let lo = Math.min(a, b);
  let hi = Math.max(a, b);
  if (hi - lo < 0.1) {
    const mid = (lo + hi) / 2;
    lo = Math.max(0, Math.min(0.9, mid - 0.05));
    hi = lo + 0.1;
  }
  return [Math.round(lo * 100) / 100, Math.round(hi * 100) / 100];
}

if (opts.mode === "target")
  emit({
    summary: "target",
    levels: totals.rows,
    quick_reached: totals.reached,
    precise_hits: totals.hits,
    hit_rate: totals.rows === 0 ? null : r3(totals.hits / totals.rows),
    reached_but_missed: totals.reached === 0 ? null : r3(totals.reachedMissed / totals.reached),
  });
else {
  const cut = l2Samples.filter((s) => s.size !== "s17x18");
  const q = (p: number) => (cut.length === 0 ? null : r3(weightedQuantile(cut, p)));
  emit({
    summary: "natural",
    samples: l2Samples.length,
    by_size: Object.fromEntries(
      [...new Set(l2Samples.map((s) => s.size))].map((size) => {
        const xs = l2Samples.filter((s) => s.size === size).map((s) => s.l2).sort((x, y) => x - y);
        return [size, { n: xs.length, min: xs[0], p50: xs[Math.floor((xs.length - 1) / 2)], max: xs[xs.length - 1] }];
      }),
    ),
    weighted: { q10: q(0.1), q35: q(0.35), q45: q(0.45), q75: q(0.75), q85: q(0.85), q95: q(0.95) },
    suggested:
      cut.length === 0
        ? null
        : {
            hard: widen(q(0.1) as number, q(0.35) as number),
            regular: widen(q(0.45) as number, q(0.75) as number),
            easy: widen(q(0.85) as number, Math.min(0.95, q(0.95) as number)),
          },
  });
}
