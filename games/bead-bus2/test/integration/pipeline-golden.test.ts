// 出关链路的黄金输出（B2-0014 §1.1、B2-0010 §3 版本规则）：只覆盖组件与骨架的计算输出，期望摘要按「组件名 → 版本」
// （含骨架版本）为键存：改了输出而对应版本没加，摘要不符即失败；加了版本而没重录期望，键不存在也失败。
// 覆盖：`harden()` 的分支矩阵（3 种排布 × 2 种加难选择 × 7 种变体 × 2 个种子，小夹具，在 shared 层注入加难上限）、
// `preciseReadings`、一次离线 `level_make`（17×18 小画作，取消入门覆盖按难档出关：9 个候选跨两波、命中不足走兜底、产出 3 件）。
// 摘要 = 规范 JSON 的 sha256 前 16 位；投影只取计算输出，与报告措辞和合同字段名无关（报告另有快照）。规格一律写成
// 字面量、不读预设（预设是可调超参数，调了不该让摘要失效）；准入只断言不变量，见 unit `testset-admission`。
// 期望值录自组件化重构前的代码（c0c3b14），重构全程不变；`level_make` 一条在 M6-2 改用小画作后按当前代码重录（原用 24×28 要 11 秒，超 unit 的 5 秒上限）。
import { createHash } from "node:crypto";
import type { InputItem } from "@erp4/sdk";
import type { ChildCall } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { canonicalJson, UNREACHABLE_POLICIES } from "../../src/server/index.ts";
import { DIFFICULTY_MODELS, LAYOUTS as LAYOUT_REGISTRY, SEARCH_STRATEGIES } from "../../src/server/registries.ts";
import {
  Board,
  beadCounts,
  deriveFleet,
  drawTarget,
  type HardenLimits,
  type HardenResult,
  harden,
  l2,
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

const digest = (value: unknown): string => createHash("sha256").update(canonicalJson(value)).digest("hex").slice(0, 16);

/** 16×16 的小夹具：24×28 场景的中间一块（7 色，21 辆车），按 17×18 的列数与 Smax 加难。 */
const SCENE = presetGrid("s24x28");
const GRID = { width: 16, height: 16, rows: SCENE.rows.slice(6, 22).map((row) => row.slice(4, 20)) };

/** 版本键：骨架 `skeleton@版本`，登记表的项用身份 `kind/key@版本`（难度模型、排布、加难选择）。 */
const SKELETON = `skeleton@${SKELETON_VERSION}`;
const MODEL = DIFFICULTY_MODELS.ref(l2.key);
const versions = (layout: string, search: string) =>
  [SKELETON, MODEL, LAYOUT_REGISTRY.ref(layout), SEARCH_STRATEGIES.ref(search)].join(" ");

const LAYOUTS = ["peel_round_robin", "peel_cluster", "peel_seeded"] as const;
const SEARCHES = ["priority", "weighted"] as const;
const SEEDS = [1n, 2n] as const;
/** 小上限让矩阵快（默认值不改）。 */
const BASE_LIMITS = { evaluations: 24, patience: 6 } as const;

/**
 * 矩阵用的规格写成字面量，不读 `specPreset`：预设是可调超参数，调了不该让摘要失效。档位区间属难度模型，随模型版本
 * （版本键里的 `difficulty_model/l2@n`）变。车位上限固定 15（矩阵按 17×18 解析）。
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
function hardenCase(layout: string, search: string, variant: Variant, seed: bigint) {
  const spec: SpecInput = {
    ...TIER_SPECS[variant.tier],
    structure: { ...TIER_SPECS[variant.tier].structure, ...variant.structure },
  };
  const resolved = resolveSpec(spec, "s17x18", DIFFICULTY_MODELS);
  return {
    grid: GRID,
    fleet: deriveFleet(beadCounts(GRID.rows), resolved.seatCap),
    spec: resolved,
    model: l2,
    target: drawTarget(resolved.difficulty, seed),
    layout: LAYOUT_REGISTRY.get(layout),
    search: SEARCH_STRATEGIES.get(search),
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
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/priority@1 | blindNull:1": "50f41fc8297c7617",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/priority@1 | blindNull:2": "c5228e5796c822c1",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/priority@1 | default:1": "50f41fc8297c7617",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/priority@1 | default:2": "c5228e5796c822c1",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/priority@1 | quick32:1": "12435c5569f5118d",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/priority@1 | quick32:2": "c5a36f3474ca7c4b",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/priority@1 | sequential:1":
    "8a2be54706bed5bc",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/priority@1 | sequential:2":
    "0fdd322033302516",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/priority@1 | slack0:1": "5a6d59f387380bbe",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/priority@1 | slack0:2": "8e733df0815ba261",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/priority@1 | slack1:1": "5a6d59f387380bbe",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/priority@1 | slack1:2": "87656b8764f9b7cd",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/priority@1 | slack2:1": "2ddff75337ac261e",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/priority@1 | slack2:2": "1afc76d1423dc02c",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/weighted@1 | blindNull:1": "54f127760425b0ac",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/weighted@1 | blindNull:2": "7144f558ad92912b",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/weighted@1 | default:1": "54f127760425b0ac",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/weighted@1 | default:2": "7144f558ad92912b",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/weighted@1 | quick32:1": "b6b8d41f1f694c1c",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/weighted@1 | quick32:2": "3e3e132eeeebe25b",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/weighted@1 | sequential:1":
    "54f127760425b0ac",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/weighted@1 | sequential:2":
    "7144f558ad92912b",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/weighted@1 | slack0:1": "040d92352be80025",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/weighted@1 | slack0:2": "1092dfb3c3a50db1",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/weighted@1 | slack1:1": "040d92352be80025",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/weighted@1 | slack1:2": "1092dfb3c3a50db1",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/weighted@1 | slack2:1": "c70ef4938d76161f",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/weighted@1 | slack2:2": "2586a5b3a5525dfb",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/priority@1 | blindNull:1":
    "766b4bb94eaa36c8",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/priority@1 | blindNull:2":
    "5ba24c8f0d7e3b72",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/priority@1 | default:1":
    "766b4bb94eaa36c8",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/priority@1 | default:2":
    "5ba24c8f0d7e3b72",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/priority@1 | quick32:1":
    "dc7d257ea8e6e485",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/priority@1 | quick32:2":
    "00db5075403d7f11",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/priority@1 | sequential:1":
    "7537ab91896d16d3",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/priority@1 | sequential:2":
    "754fca6b0004bada",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/priority@1 | slack0:1":
    "f2d245c8af3a535e",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/priority@1 | slack0:2":
    "71b64099ab149092",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/priority@1 | slack1:1":
    "f2d245c8af3a535e",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/priority@1 | slack1:2":
    "6377e6b7af5b0a65",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/priority@1 | slack2:1":
    "392b38c481a3f059",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/priority@1 | slack2:2":
    "a348467a2d8c2808",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/weighted@1 | blindNull:1":
    "c1b4b1d7c8824c62",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/weighted@1 | blindNull:2":
    "0abb70ccbc1820cb",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/weighted@1 | default:1":
    "c1b4b1d7c8824c62",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/weighted@1 | default:2":
    "0abb70ccbc1820cb",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/weighted@1 | quick32:1":
    "2596fbb8f63ca9db",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/weighted@1 | quick32:2":
    "16b30577522e2efb",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/weighted@1 | sequential:1":
    "b9d13e5e5b61e9e2",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/weighted@1 | sequential:2":
    "0abb70ccbc1820cb",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/weighted@1 | slack0:1":
    "999aed9ed1eb9385",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/weighted@1 | slack0:2":
    "d0e99c15173e6072",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/weighted@1 | slack1:1":
    "1b857b2e327930c8",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/weighted@1 | slack1:2":
    "06bdfa7b4508d11c",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/weighted@1 | slack2:1":
    "0d4f777537cb4704",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/weighted@1 | slack2:2":
    "55f823c1d0a10d77",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/priority@1 | blindNull:1": "068af85be5b44e3f",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/priority@1 | blindNull:2": "e5142467a51d0f46",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/priority@1 | default:1": "068af85be5b44e3f",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/priority@1 | default:2": "e5142467a51d0f46",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/priority@1 | quick32:1": "abfdb2f8c2656c0d",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/priority@1 | quick32:2": "6bb7681c8aab198e",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/priority@1 | sequential:1": "ff2af7b8dc764df1",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/priority@1 | sequential:2": "e8669e93a30d100b",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/priority@1 | slack0:1": "0ce88e9ca2bb60c1",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/priority@1 | slack0:2": "5998b25029694e66",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/priority@1 | slack1:1": "69b5f9d0aca6266a",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/priority@1 | slack1:2": "5998b25029694e66",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/priority@1 | slack2:1": "f5fa8cd159f52353",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/priority@1 | slack2:2": "82be7d6d3966c510",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/weighted@1 | blindNull:1": "144ae73995e7a58d",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/weighted@1 | blindNull:2": "9acc40e362671422",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/weighted@1 | default:1": "144ae73995e7a58d",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/weighted@1 | default:2": "9acc40e362671422",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/weighted@1 | quick32:1": "afdd0720ce0b150b",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/weighted@1 | quick32:2": "3ff66fc0356b06ea",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/weighted@1 | sequential:1": "3b6c1edc10fa8291",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/weighted@1 | sequential:2": "b3003dc7039e2807",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/weighted@1 | slack0:1": "2088e76cb995a821",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/weighted@1 | slack0:2": "ce34efe0251b2b41",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/weighted@1 | slack1:1": "7276f91e5e543bd0",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/weighted@1 | slack1:2": "ce34efe0251b2b41",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/weighted@1 | slack2:1": "01f99190d3b2e148",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/weighted@1 | slack2:2": "4c287b8c4c1b8bae",
};

const MATRIX = LAYOUTS.flatMap((layout) =>
  SEARCHES.flatMap((search) =>
    Object.keys(VARIANTS).flatMap((variant) => SEEDS.map((seed) => ({ layout, search, variant, seed }))),
  ),
);

describe("harden() golden output", () => {
  test.each(MATRIX)("$layout · $search · $variant · seed $seed", ({ layout, search, variant, seed }) => {
    const r = harden(hardenCase(layout, search, VARIANTS[variant] as Variant, seed));
    expect(digest(hardenProjection(r))).toBe(HARDEN_DIGESTS[`${versions(layout, search)} | ${variant}:${seed}`]);
  });
});

const PRECISE_DIGESTS: Readonly<Record<string, string>> = {
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/priority@1 | 1": "395c54230daf36c2",
  "skeleton@5 difficulty_model/l2@1 layout/peel_cluster@1 search_strategy/priority@1 | 2": "12be9b3a15fab34d",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/priority@1 | 1": "33b4ac2fddde1a1a",
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/priority@1 | 2": "3b44b83be4f202ed",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/priority@1 | 1": "c501d9000644c09d",
  "skeleton@5 difficulty_model/l2@1 layout/peel_seeded@1 search_strategy/priority@1 | 2": "a9defb48ba5f43e4",
};

describe("preciseReadings() golden output", () => {
  test.each(LAYOUTS.flatMap((layout) => SEEDS.map((seed) => ({ layout, seed }))))(
    "$layout · seed $seed",
    ({ layout, seed }) => {
      const input = hardenCase(layout, "priority", VARIANTS.slack0 as Variant, seed);
      const r = harden(input);
      if (r.status !== "BUILT") throw new Error(r.detail);
      const board = Board.of({ width: GRID.width, height: GRID.height, rows: GRID.rows, columns: r.columns });
      const precise = preciseReadings(board, {
        model: l2,
        witness: r.witness,
        seed: new SplitMix64(input.candidate).nextUint32(),
        candidate: input.candidate,
      });
      expect(digest(precise)).toBe(PRECISE_DIGESTS[`${versions(layout, "priority")} | ${seed}`]);
    },
  );
});

/** testset-v3 的冻结画作做成画作件输入（色数按当前预设区间放进来，见 `admissiblePng`）。 */
function testsetArtwork(file: string): InputItem {
  const content = admissiblePng(file);
  return {
    item_id: `testset-${file}`,
    product: "artwork",
    attributes: { title: file },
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
  "skeleton@5 difficulty_model/l2@1 layout/peel_round_robin@1 search_strategy/priority@1 unreachable_policy/nearest@1":
    {
      builds: "3a093d7cf53427db",
      measurements: "fa9144a8e3133104",
      picked: [0, 1, 8],
      contents: ["47f0165d551397ce", "358099f29fe2f1bd", "6ec9dbdaa19edd6f"],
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
              (child.type === "bead_bus2.level_build" ? builds : measurements).push(end.outcome.result);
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
    expect(submitted.filter((c) => c.type === "bead_bus2.level_build")).toHaveLength(9);
    expect({
      builds: digest(builds.map(buildProjection)),
      measurements: digest(measurements.map(measureProjection)),
      picked,
      contents,
    }).toEqual(MAKE_DIGESTS[`${versions("peel_round_robin", "priority")} ${UNREACHABLE_POLICIES.ref("nearest")}`]);
  });
});
