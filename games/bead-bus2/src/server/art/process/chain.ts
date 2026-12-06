// 链路（B2-0005 §4.3、§4.5，R65）：加工工艺共用的公共函数——固定段 `fixedSteps` 与回环 `beamLoop`。链路的记录只由它们产出
// （报告的固定记录点稳定，工艺不写记录代码）；每一步之后 `checkStep` 核对工序约束。回环是链路内的束搜索：每一步从保留的
// 状态出发把回环工序各试一遍 → 过护栏 → 少局数粗筛排序、前 `candidates` 个按默认局数量 → 损失比出发状态降够
// `LOOP_MIN_DELTA` 的与原来保留的状态一起按链路内挑选规则排、留前 `keep` 个；保留的状态没变即停（无进步），都命中或步数
// 到上限也停。量画面由骨架经上下文给出（`judge`），工艺不自己取尺子。
import { staticPeel } from "../../../shared/features/index.ts";
import { SplitMix64 } from "../../../shared/random.ts";
import { Geometry } from "../../../shared/rules/board.ts";
import { admissionChecks, type Check, failedChecks } from "../admission.ts";
import type { Grid } from "../image.ts";
import { CHAIN_PICK, type ChainScore } from "../picks.ts";
import { assessPicture, CHOICE_KEYS, type PictureAssessment } from "../picture/index.ts";
import type { ArtSize } from "../sizes.ts";
import { checkStep, type ProcessFocus, type Step } from "./step.ts";

/** 回环里随机工序每步试几个种子（确定工序试 1 次）；认落点的工序对落点另试同样次数。 */
export const LOOP_TRIES = 2;
/** 回环粗筛的局数（R65）：每步先用这么多局的画面读数把全部尝试排一遍，入围的再按默认局数量（量画面是回环的主要开销）。 */
export const LOOP_SCREEN_GAMES = 8;
/** 回环接受一步所需的最小损失下降（未取整损失）。 */
export const LOOP_MIN_DELTA = 0.01;
/** 加工改动格占全部珠子的上限（R64）：超过的候选不准入。 */
export const CHANGED_SHARE_MAX = 0.35;

/** 链路里一步的记录。 */
export interface ProcessStep {
  readonly key: string;
  readonly version: number;
  readonly changed: number;
  readonly note: string;
  /** 来自固定段还是回环（R65）。 */
  readonly source: "PLAN" | "LOOP";
  /** 回环步的种子（十进制；确定工序为 null）与步后画面损失（两位小数）；固定段不逐步量，为 null。 */
  readonly seed: string | null;
  readonly loss: number | null;
}

export type LoopStop = "HIT" | "NO_GAIN" | "MAX_STEPS" | "OFF" | "NOT_ADMITTED";

/** 回环一步里入围（按默认局数细量）的一个尝试。 */
export interface LoopFinalist {
  /** 从第几个保留状态出发（从 0 起，按上一步的名次）。 */
  readonly parent: number;
  readonly key: string;
  readonly version: number;
  readonly note: string;
  readonly changed: number;
  /** 粗筛损失（少局数）与入围后的损失（默认局数），两位小数。 */
  readonly quick_loss: number;
  readonly loss: number;
  /** 损失比出发状态降够 `LOOP_MIN_DELTA`（够格进保留）。 */
  readonly improved: boolean;
  /** 这一步后被保留时的名次（从 1 起）；没保留为 null。 */
  readonly kept: number | null;
  /** 被保留时的网格（报告画图用）；没保留为 null。 */
  readonly grid: Grid | null;
}

export interface LoopRound {
  readonly step: number;
  /** 过了护栏的尝试数（粗筛排序的对象）。 */
  readonly screened: number;
  readonly finalists: readonly LoopFinalist[];
}

/** 一张网格的评估：保真分、准入、画面（回环每一步与最终候选都用它）。 */
export interface Judged {
  readonly grid: Grid;
  readonly changed: number;
  readonly fidelity: number;
  readonly checks: readonly Check[];
  readonly problems: string[];
  readonly picture: PictureAssessment;
}

/** 评估一张网格；`games` 给了就是回环粗筛的少局数读数（不进最终候选）。 */
export type Judge = (grid: Grid, games?: number) => Judged;

/** 工艺的上下文（骨架造）：评估函数与可选的观察点（每条链路的每一步网格，审阅时重画中间图，不进检查点）。 */
export interface ChainContext {
  readonly judge: Judge;
  readonly trace?: (step: ProcessStep | null, grid: Grid) => void;
}

/** 回环设置：至多几步、每步入围几个、保留几个。 */
export interface LoopSettings {
  readonly steps: number;
  readonly candidates: number;
  readonly keep: number;
}

/** 工艺的入参：合并后的网格、尺寸、链路种子（十进制 uint64）与回环设置。 */
export interface ChainInput {
  readonly grid: Grid;
  readonly size: ArtSize;
  readonly seed: string;
  readonly loop: LoopSettings;
}

/** 工艺的交付：停止原因、起点损失、最后保留的状态（按链路内名次）与回环每步的记录。 */
export interface ChainOutput {
  readonly stop: LoopStop;
  readonly start_loss: number;
  readonly states: readonly { readonly grid: Grid; readonly steps: readonly ProcessStep[] }[];
  readonly rounds: readonly LoopRound[];
}

const percent = (v: number) => `${Math.round(v * 1000) / 10}%`;

/**
 * 一张原图的评估函数（骨架造，同一张图的全部链路共用缓存）：改动格数相对 `base`；保真分按容差保真分的下降扣减；准入
 * 加「改动过多」一条；画面读数由画面尺子给出。
 */
export function makeJudge(base: Grid, size: ArtSize, fidelity: number, tolerant: (grid: Grid) => number): Judge {
  const beads = base.rows.join("").replaceAll(".", "").length;
  const baseTolerant = tolerant(base);
  const changedOf = (grid: Grid) => {
    let changed = 0;
    for (let y = 0; y < base.height; y++)
      for (let x = 0; x < base.width; x++)
        if ((base.rows[y] as string)[x] !== (grid.rows[y] as string)[x]) changed += 1;
    return changed;
  };
  const once = (grid: Grid, games?: number): Judged => {
    const changed = changedOf(grid);
    const f = changed === 0 ? fidelity : Math.min(1, Math.max(0, fidelity - (baseTolerant - tolerant(grid))));
    const checks = admissionChecks(grid, size);
    const problems = failedChecks(checks);
    const share = beads === 0 ? 0 : changed / beads;
    if (share > CHANGED_SHARE_MAX)
      problems.push(`加工改动过多：改了 ${percent(share)} 的格子，上限 ${percent(CHANGED_SHARE_MAX)}`);
    return { grid, changed, fidelity: f, checks, problems, picture: assessPicture(grid, size, f, undefined, games) };
  };
  // 同一张图的不同链路、不同尝试常落到同一张网格上（如补线后再回环），按网格缓存评估。
  const cache = new Map<string, Judged>();
  return (grid, games) => {
    const key = `${games ?? "full"}|${grid.rows.join("/")}`;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const result = once(grid, games);
    cache.set(key, result);
    return result;
  };
}

/**
 * 回环的落点（R65）：分段可选色里越界最多的一段（都在区间内时为 null）；这一段对应的格按静态剥层的进度分（层号从浅到
 * 深累计珠数，落在该段占比里的层），与画面层模拟的分段同口径。铺满的画每层就是一行，开局一段是底下几行。
 */
export function loopFocus(grid: Grid, picture: PictureAssessment): ProcessFocus | null {
  let band = -1;
  let worst = 0;
  CHOICE_KEYS.forEach((key, b) => {
    const gap = picture.gaps[key] ?? 0;
    if (gap > worst) [band, worst] = [b, gap];
  });
  if (band < 0) return null;
  const peel = staticPeel(new Geometry(grid.width, grid.height, grid.rows));
  const total = peel.perLayer.reduce((sum, layer) => sum + layer.reduce((a, n) => a + n, 0), 0);
  const bandOfLayer: number[] = [];
  let before = 0;
  for (const layer of peel.perLayer) {
    bandOfLayer.push(Math.min(CHOICE_KEYS.length - 1, Math.floor((before / total) * CHOICE_KEYS.length)));
    before += layer.reduce((a, n) => a + n, 0);
  }
  const cells = new Uint8Array(grid.width * grid.height);
  peel.cellLayer.forEach((layer, p) => {
    if (layer >= 0 && bandOfLayer[layer] === band) cells[p] = 1;
  });
  return { band, cells };
}

/** 回环一步的种子：由「链路种子、步号、出发状态与工序（及落点）、第几次尝试」推出。 */
export function loopSeed(chain: bigint, step: number, label: string, attempt: number): bigint {
  return variantSeed(Number(chain % 0xffffffffn), step, label, attempt);
}

/** 链路的种子：由「任务种子、第几张图、工艺、第几个变体」推出（FNV-1a 64 散列后做 SplitMix64 的种子），可复现。 */
export function variantSeed(seed: number, image: number, craft: string, variant: number): bigint {
  let h = 0xcbf29ce484222325n;
  for (const ch of `${seed}:${image}:${craft}:${variant}`) {
    h ^= BigInt(ch.codePointAt(0) as number);
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h;
}

/** 固定段：按顺序跑工序，共用一条随机数流（链路种子）；每步核对约束、记一行。 */
export function fixedSteps(
  craft: string,
  steps: readonly Step[],
  input: ChainInput,
  ctx: ChainContext,
): { readonly grid: Grid; readonly steps: readonly ProcessStep[] } {
  const rng = new SplitMix64(BigInt(input.seed));
  let grid = input.grid;
  const records: ProcessStep[] = [];
  for (const step of steps) {
    const stepInput = { grid, size: input.size };
    const outcome = step.apply(stepInput, { rng });
    checkStep(craft, step, stepInput, outcome);
    const record: ProcessStep = {
      key: step.key,
      version: step.version,
      changed: outcome.changed,
      note: outcome.note,
      source: "PLAN",
      seed: null,
      loss: null,
    };
    records.push(record);
    grid = outcome.grid;
    ctx.trace?.(record, grid);
  }
  return { grid, steps: records };
}

/** 回环里一个保留的状态：评估与走到它的步骤。 */
interface Beam {
  readonly judged: Judged;
  readonly steps: readonly ProcessStep[];
}

/** 回环一步的一个尝试（过了护栏）。 */
interface Expansion {
  readonly parent: number;
  readonly quick: Judged;
  readonly grid: Grid;
  readonly step: ProcessStep;
}

/** 护栏（R65）：准入；保真分不降到下沿以下（已在下沿以下不再降）；孤点率不超上沿（已超不再升）。 */
function guarded(from: Judged, to: Judged): boolean {
  if (to.problems.length > 0) return false;
  const floor = from.picture.resolved.intervals.fidelity?.[0] ?? 0;
  if (to.fidelity < Math.min(floor, from.fidelity)) return false;
  const ceiling = from.picture.resolved.intervals.noise?.[1] ?? 1;
  return to.picture.values.noise <= Math.max(ceiling, from.picture.values.noise);
}

const scoreOf = (j: Judged): ChainScore => ({ raw_loss: j.picture.raw_loss, changed: j.changed, fidelity: j.fidelity });
const keyOfGrid = (grid: Grid) => grid.rows.join("/");

/** 回环：从固定段的结果出发，按 `tries` 的顺序试工序（顺序进种子与平局，改了即改回放结果）。 */
export function beamLoop(
  craft: string,
  tries: readonly Step[],
  start: { readonly grid: Grid; readonly steps: readonly ProcessStep[] },
  input: ChainInput,
  ctx: ChainContext,
): ChainOutput {
  const { judge } = ctx;
  const { size, loop } = input;
  const seed = BigInt(input.seed);
  const first: Beam = { judged: judge(start.grid), steps: start.steps };
  let beam: Beam[] = [first];
  const rounds: LoopRound[] = [];
  let stop: LoopStop = loop.steps === 0 ? "OFF" : first.judged.problems.length > 0 ? "NOT_ADMITTED" : "MAX_STEPS";
  for (let n = 1; stop === "MAX_STEPS" && n <= loop.steps; n++) {
    if (beam.every((b) => b.judged.picture.hit)) {
      stop = "HIT";
      break;
    }
    const screened = expand(beam, n);
    // 粗筛：少局数的读数排序（护栏与孤点率、保真分都与局数无关），入围的再按默认局数量。
    screened.sort((a, b) => a.quick.picture.raw_loss - b.quick.picture.raw_loss || a.step.changed - b.step.changed);
    const finalists = screened.slice(0, loop.candidates).map((e) => {
      const full = judge(e.grid);
      const parent = beam[e.parent] as Beam;
      const improved = full.picture.raw_loss <= parent.judged.picture.raw_loss - LOOP_MIN_DELTA;
      return { ...e, full, improved };
    });
    // 保留：原来保留的状态 + 降够了的入围者，网格相同的只算一次（先到的算），按链路内挑选规则留前 `keep` 个。
    const pool: { beam: Beam; from: number | null }[] = beam.map((b) => ({ beam: b, from: null }));
    finalists.forEach((f, i) => {
      if (!f.improved) return;
      const parent = beam[f.parent] as Beam;
      pool.push({
        beam: { judged: f.full, steps: [...parent.steps, { ...f.step, loss: f.full.picture.loss }] },
        from: i,
      });
    });
    const unique: typeof pool = [];
    const pooled = new Set<string>();
    for (const p of pool) {
      const key = keyOfGrid(p.beam.judged.grid);
      if (pooled.has(key)) continue;
      pooled.add(key);
      unique.push(p);
    }
    // 同分保持先后：原来保留的状态排在新状态前。
    const next = unique
      .map((p, order) => ({ p, order }))
      .sort((a, b) => CHAIN_PICK.compare(scoreOf(a.p.beam.judged), scoreOf(b.p.beam.judged)) || a.order - b.order)
      .slice(0, loop.keep)
      .map(({ p }) => p);
    const keptRank = new Map<number, number>();
    next.forEach((p, r) => {
      if (p.from !== null) keptRank.set(p.from, r + 1);
    });
    rounds.push({
      step: n,
      screened: screened.length,
      finalists: finalists.map((f, i) => {
        const kept = keptRank.get(i) ?? null;
        return {
          parent: f.parent,
          key: f.step.key,
          version: f.step.version,
          note: f.step.note,
          changed: f.step.changed,
          quick_loss: f.quick.picture.loss,
          loss: f.full.picture.loss,
          improved: f.improved,
          kept,
          grid: kept === null ? null : f.full.grid,
        };
      }),
    });
    if (keptRank.size === 0) {
      stop = "NO_GAIN";
      break;
    }
    beam = next.map((p) => p.beam);
    for (const p of next) if (p.from !== null) ctx.trace?.(p.beam.steps.at(-1) as ProcessStep, p.beam.judged.grid);
  }
  if (stop === "MAX_STEPS" && beam.every((b) => b.judged.picture.hit)) stop = "HIT";
  return {
    stop,
    start_loss: first.judged.picture.loss,
    states: beam.map((b) => ({ grid: b.judged.grid, steps: b.steps })),
    rounds,
  };

  /** 回环一步的全部尝试：从每个没命中的保留状态出发，回环工序各试一遍（认落点的再对落点试），过护栏的留下。 */
  function expand(from: readonly Beam[], n: number): Expansion[] {
    const screened: Expansion[] = [];
    from.forEach((state, parent) => {
      const current = state.judged;
      if (current.picture.hit) return;
      const focus = loopFocus(current.grid, current.picture);
      const attempts = tries.flatMap((step) =>
        focus !== null && step.focusable
          ? [
              { step, focus: null },
              { step, focus },
            ]
          : [{ step, focus: null }],
      );
      for (const { step, focus: at } of attempts) {
        for (let attempt = 1; attempt <= (step.variable ? LOOP_TRIES : 1); attempt++) {
          // 种子按路径推出：链路种子、步号、出发状态的名次、工序与落点、第几次尝试。
          const label = `${parent}:${at === null ? step.key : `${step.key}@${at.band}`}`;
          const stepSeed = loopSeed(seed, n, label, attempt);
          const stepInput = { grid: current.grid, size, ...(at === null ? {} : { focus: at }) };
          const outcome = step.apply(stepInput, { rng: new SplitMix64(stepSeed) });
          checkStep(craft, step, stepInput, outcome);
          if (outcome.changed === 0) continue;
          const quick = judge(outcome.grid, LOOP_SCREEN_GAMES);
          if (!guarded(current, quick)) continue;
          screened.push({
            parent,
            quick,
            grid: outcome.grid,
            step: {
              key: step.key,
              version: step.version,
              changed: outcome.changed,
              note: at === null ? outcome.note : `第 ${at.band + 1} 段：${outcome.note}`,
              source: "LOOP",
              seed: step.variable ? stepSeed.toString() : null,
              loss: null,
            },
          });
        }
      }
    });
    return screened;
  }
}
