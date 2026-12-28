// 出关链路的黄金输出（B2-0014 §1.1、B2-0010 §3 版本规则）：只覆盖组件与骨架的计算输出，期望摘要按「组件名 → 版本」
// （含骨架版本）为键存：改了输出而对应版本没加，摘要不符即失败；加了版本而没重录期望，键不存在也失败。
// 覆盖：`harden()` 的分支矩阵（7 种变体 × 2 个种子，小夹具，在 shared 层注入加难上限）、
// `preciseReadings`、一次离线 `level_make`（17×18 小画作，取消入门覆盖按难档出关：9 个候选跨两波、命中不足走兜底、产出 3 件）。
// 摘要 = 规范 JSON 的 sha256 前 16 位；投影只取计算输出，与报告措辞和合同字段名无关（报告另有快照）。规格一律写成
// 字面量、不读预设（预设是可调超参数，调了不该让摘要失效）；准入只断言不变量，见 unit `testset-admission`。
// 期望值录自组件化重构前的代码（c0c3b14），重构全程不变；`level_make` 一条在 M6-2 改用小画作后按当前代码重录（原用 24×28 要 11 秒，超 unit 的 5 秒上限）。
// 2026-12-08 按 51 色调色板重录：夹具颜色键随调色板重映射（f2bbd42），颜色键与色值变了，算法与版本未变（精测读数摘要不变）。
import { createHash } from "node:crypto";
import type { ChildCall, TestInputItem } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { canonicalJson } from "../../src/server/index.ts";
import { DIFFICULTY_RULERS } from "../../src/server/registries.ts";
import {
  Board,
  beadCounts,
  deriveFleet,
  drawTarget,
  type HardenLimits,
  type HardenResult,
  harden,
  preciseReadings,
  resolveSpec,
  SKELETON_VERSION,
  type SpecInput,
  SplitMix64,
  STREAMS,
} from "../../src/shared/index.ts";
import { contentOf, reportOf, runMake } from "../unit/support/make.ts";
import { presetGrid } from "../unit/support/presets.ts";
import { admissiblePng } from "../unit/support/testset.ts";

const l2 = DIFFICULTY_RULERS.get("l2");

const digest = (value: unknown): string => createHash("sha256").update(canonicalJson(value)).digest("hex").slice(0, 16);

/** 16×16 的小夹具：24×28 场景的中间一块（7 色，21 辆车），按 17×18 的列数与 Smax 加难。 */
const SCENE = presetGrid("s24x28");
const GRID = { width: 16, height: 16, rows: SCENE.rows.slice(6, 22).map((row) => row.slice(4, 20)) };

/** 版本键：骨架 `skeleton@版本`（含排布、加难选择与不可达时的处理）与难度尺子的身份 `difficulty_ruler/key@版本`。 */
const VERSIONS = `skeleton@${SKELETON_VERSION} ${DIFFICULTY_RULERS.ref(l2.key)}`;
const SEEDS = [1n, 2n] as const;
/** 小上限让矩阵快（默认值不改）。 */
const BASE_LIMITS = { evaluations: 24, patience: 6 } as const;

/**
 * 矩阵用的规格写成字面量，不读 `specPreset`：预设是可调超参数，调了不该让摘要失效。胜率区间属难度模型，随模型版本
 * （版本键里的 `difficulty_ruler/l2@n`）变。车位上限固定 15（矩阵按 17×18 解析）。
 */
const TIER_SPECS: Readonly<Record<"regular" | "hard", SpecInput>> = {
  regular: {
    key: "regular",
    title: "常规",
    difficulty: { model: "l2", tier: "regular" },
    structure: { seat_cap: 15, colors: null, blind_max: 1, dock_slack_min: 1, mechanisms: null },
    by_size: {},
  },
  hard: {
    key: "hard",
    title: "难",
    difficulty: { model: "l2", tier: "hard" },
    structure: { seat_cap: 15, colors: null, blind_max: 1, dock_slack_min: 0, mechanisms: null },
    by_size: {},
  },
};

interface Variant {
  readonly tier: "regular" | "hard";
  readonly structure?: Partial<SpecInput["structure"]>;
  readonly limits?: Partial<HardenLimits>;
}

const VARIANTS: Readonly<Record<string, Variant>> = {
  default: { tier: "regular" },
  quick32: { tier: "regular", limits: { games: 32 } },
  sequential: { tier: "regular", limits: { sequential: true } },
  slack0: { tier: "hard", structure: { dock_slack_min: 0 } },
  slack1: { tier: "hard", structure: { dock_slack_min: 1 } },
  slack2: { tier: "hard", structure: { dock_slack_min: 2 } },
  blindNull: { tier: "regular", structure: { blind_max: null } },
};

/** 一个矩阵格的加难输入（随重构的接口改写，摘要不变）。 */
function hardenCase(variant: Variant, seed: bigint) {
  const spec: SpecInput = {
    ...TIER_SPECS[variant.tier],
    structure: { ...TIER_SPECS[variant.tier].structure, ...variant.structure },
  };
  const resolved = resolveSpec(spec, "s17x18", l2);
  return {
    grid: GRID,
    fleet: deriveFleet(beadCounts(GRID.rows), resolved.seatCap),
    spec: resolved,
    difficulty: l2.meta,
    target: drawTarget(resolved.difficulty, seed),
    candidate: STREAMS.candidate(seed, 0),
    limits: { ...BASE_LIMITS, ...variant.limits } as Partial<HardenLimits>,
  };
}

/** 加难输出的投影：关卡、见证、快测与加测胜局、含撤回的完整轨迹、撤回计数、起点结束原因、余量判定计数。 */
function hardenProjection(r: HardenResult) {
  if (r.status !== "BUILT") return { status: r.status, detail: r.detail, evaluations: r.evaluations };
  return {
    status: r.status,
    start: r.start,
    columns: r.columns.map((column) => column.map((car) => `${car.color}${car.seats}`)),
    witness: r.witness,
    quick: [r.quick.wins, r.quick.games],
    extra: r.extra === null ? null : [r.extra.wins, r.extra.games],
    loss: r.loss.loss,
    reached: r.reached,
    evaluations: r.evaluations,
    trace: r.trace.map((s) => [
      s.evaluation,
      s.start,
      s.op,
      s.target,
      s.k,
      s.accepted,
      s.reason,
      s.wins,
      s.games,
      s.loss,
      s.extra,
      s.solverWitness,
    ]),
    retractions: r.retractions,
    startEnds: r.startEnds,
    dockChecks: r.dockChecks,
  };
}

/** 现行代码的摘要（第 1 步写死；重构中任何一格变化都要先查原因）。 */
const HARDEN_DIGESTS: Readonly<Record<string, string>> = {
  "skeleton@5 difficulty_ruler/l2@1 | blindNull:1": "877479f72226527c",
  "skeleton@5 difficulty_ruler/l2@1 | blindNull:2": "5ad72d415830e294",
  "skeleton@5 difficulty_ruler/l2@1 | default:1": "877479f72226527c",
  "skeleton@5 difficulty_ruler/l2@1 | default:2": "5ad72d415830e294",
  "skeleton@5 difficulty_ruler/l2@1 | quick32:1": "1c48e8fc9178c073",
  "skeleton@5 difficulty_ruler/l2@1 | quick32:2": "a61a78efe73caf3c",
  "skeleton@5 difficulty_ruler/l2@1 | sequential:1": "d935439b31782fb1",
  "skeleton@5 difficulty_ruler/l2@1 | sequential:2": "03eebc8c151ab4e0",
  "skeleton@5 difficulty_ruler/l2@1 | slack0:1": "ed9c679cc4689fbb",
  "skeleton@5 difficulty_ruler/l2@1 | slack0:2": "d3d100d938522a85",
  "skeleton@5 difficulty_ruler/l2@1 | slack1:1": "ed9c679cc4689fbb",
  "skeleton@5 difficulty_ruler/l2@1 | slack1:2": "7b80d2b241faebf5",
  "skeleton@5 difficulty_ruler/l2@1 | slack2:1": "a21f1cb1531d0b25",
  "skeleton@5 difficulty_ruler/l2@1 | slack2:2": "af3642cd0b7db553",
};

const MATRIX = Object.keys(VARIANTS).flatMap((variant) => SEEDS.map((seed) => ({ variant, seed })));

describe("harden() golden output", () => {
  test.each(MATRIX)("$variant · seed $seed", ({ variant, seed }) => {
    const r = harden(hardenCase(VARIANTS[variant] as Variant, seed));
    expect(digest(hardenProjection(r))).toBe(HARDEN_DIGESTS[`${VERSIONS} | ${variant}:${seed}`]);
  });
});

const PRECISE_DIGESTS: Readonly<Record<string, string>> = {
  "skeleton@5 difficulty_ruler/l2@1 | 1": "33b4ac2fddde1a1a",
  "skeleton@5 difficulty_ruler/l2@1 | 2": "3b44b83be4f202ed",
};

describe("preciseReadings() golden output", () => {
  test.each(SEEDS.map((seed) => ({ seed })))("seed $seed", ({ seed }) => {
    const input = hardenCase(VARIANTS.slack0 as Variant, seed);
    const r = harden(input);
    if (r.status !== "BUILT") throw new Error(r.detail);
    const board = Board.of({ width: GRID.width, height: GRID.height, rows: GRID.rows, columns: r.columns });
    const precise = preciseReadings(board, {
      difficulty: l2.meta,
      witness: r.witness,
      seed: new SplitMix64(input.candidate).nextUint32(),
      candidate: input.candidate,
    });
    expect(digest(precise)).toBe(PRECISE_DIGESTS[`${VERSIONS} | ${seed}`]);
  });
});

/** testset-v3 的冻结画作做成画作件输入（色数按当前预设区间放进来，见 `admissiblePng`）。 */
function testsetArtwork(file: string): TestInputItem {
  const content = admissiblePng(file);
  return {
    item_id: `testset-${file}`,
    product: "artwork",
    attributes: { title: file, usage: "production" },
    content,
    media_type: "image/png",
  };
}

const ARTWORKS = { s17x18: "s17x18_红苹果.png" } as const;

// biome-ignore lint/suspicious/noExplicitAny: child results are projected loosely; their shapes are the Job contracts.
type Loose = any;

/** `level_build` 结果的投影（计算输出）。 */
const buildProjection = (b: Loose) =>
  b.status !== "BUILT"
    ? [b.index, b.status, b.detail, b.evaluations]
    : [
        b.index,
        b.status,
        b.start,
        b.starts,
        b.columns,
        b.witness,
        b.quick,
        b.extra,
        b.loss,
        b.direction,
        b.reached,
        b.base_loss,
        b.evaluations,
        b.retractions,
        b.extra_tests,
        b.hard_ends,
        b.dock_checks,
        b.trace,
        b.violations,
      ];

/** `level_measure` 结果的投影（计算输出）。 */
const measureProjection = (m: Loose) => [m.index, m.status, m.readings, m.exact, m.dock_proof ?? null];

const MAKE_DIGESTS: Readonly<Record<string, unknown>> = {
  "skeleton@5 difficulty_ruler/l2@1": {
    builds: "9aecc85d470539a3",
    measurements: "fa9144a8e3133104",
    picked: [0, 1, 8],
    // 2026-12-23 关卡格式名改为 `pixel-bus-level@2`（游戏改名），内容里只有它一处变化：把它换回 `bead-bus2-level@2`
    // 后摘要逐个等于旧值 f5fd6bf5…、ceb2cbf1…、427cd157…；构建、量测与选中不变。
    contents: ["7654b05d862c25bb", "d22f244284b27c0b", "87b035db3959aa30"],
  },
};

/** 「难」预设去掉 17×18 的入门覆盖：小画作也按难档出关，第一波命中不足、要跑第二波与兜底。 */
const NO_INTRO_HARD = {
  key: "hard-no-intro",
  title: "难（无入门覆盖）",
  difficulty: { model: "l2", tier: "hard" },
  structure: { seat_cap: 15, dock_slack_min: 0 },
};

describe("level_make golden output (offline)", () => {
  test("9 candidates over two waves, count 3", async () => {
    let submitted: readonly ChildCall[] = [];
    const builds: unknown[] = [];
    const measurements: unknown[] = [];
    const run = await runMake(
      { spec: NO_INTRO_HARD, seed: 4242, candidates: 9, count: 3, config: { stop: { evaluations: 10 } } },
      testsetArtwork(ARTWORKS.s17x18),
      {
        onSubmitted: (value) => {
          submitted = value;
        },
        smallStop: false,
        observe: {
          childEnded: (child, end) => {
            if ("outcome" in end && end.outcome.state === "SUCCEEDED")
              (child.type === "pixel_bus.level_build" ? builds : measurements).push(end.outcome.result);
          },
        },
      },
    );
    // 选中的是第几号候选：关卡名不带序号（B2-0003 §4），读报告里的「选中候选 N」（从 1 数）。
    const picked = run.output.items.map((_, i) => {
      const found = /选中候选 (\d+)（名次/.exec(JSON.stringify(reportOf(run.output, i)));
      if (found === null) throw new Error(`item ${i}: report names no chosen candidate`);
      return Number(found[1]) - 1;
    });
    const contents = run.output.items.map((_, i) => digest(contentOf(run.output, i)));
    expect(submitted.filter((c) => c.type === "pixel_bus.level_build")).toHaveLength(9);
    expect({
      builds: digest(builds.map(buildProjection)),
      measurements: digest(measurements.map(measureProjection)),
      picked,
      contents,
    }).toEqual(MAKE_DIGESTS[VERSIONS]);
  });
});
