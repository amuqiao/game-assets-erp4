// 出关链路重构的特征测试（B2-0014 §1.1 重构基线，R47）：把现行代码的计算输出摘要写死，组件化重构的每一步都必须
// 保持这些摘要不变。覆盖：`harden()` 的分支矩阵（3 种排布 × 2 种加难选择 × 7 种变体 × 2 个种子，小夹具，在 shared 层
// 注入加难上限）、`preciseReadings`、`admitLevel` 的 N 与目标点、一次离线 `level_make`（9 个候选跨两波、产出 2 件）。
// 摘要 = 规范 JSON 的 sha256 前 16 位；投影只取计算输出，与报告措辞和合同字段名无关。
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { InputItem } from "@erp4/sdk";
import type { FakeSubmittedChild } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { admitLevel, canonicalJson } from "../../src/server/index.ts";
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
  type SpecInput,
  SplitMix64,
  STREAMS,
  specPreset,
} from "../../src/shared/index.ts";
import { childPlayer, contentOf, runMake } from "./support/make.ts";
import { presetGrid } from "./support/presets.ts";

const digest = (value: unknown): string => createHash("sha256").update(canonicalJson(value)).digest("hex").slice(0, 16);

/** 16×16 的小夹具：24×28 场景的中间一块（7 色，21 辆车），按 17×18 的列数与 Smax 加难。 */
const SCENE = presetGrid("s24x28");
const GRID = { width: 16, height: 16, rows: SCENE.rows.slice(6, 22).map((row) => row.slice(4, 20)) };

const LAYOUTS = ["peel_round_robin", "peel_cluster", "peel_seeded"] as const;
const SEARCHES = ["priority", "weighted"] as const;
const SEEDS = [1n, 2n] as const;
/** 小上限让矩阵快（默认值不改）。 */
const BASE_LIMITS = { evaluations: 24, patience: 6 } as const;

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
  const preset = specPreset(variant.tier);
  const spec: SpecInput = { ...preset, by_size: {}, structure: { ...preset.structure, ...variant.structure } };
  const resolved = resolveSpec(spec, "s17x18");
  return {
    grid: GRID,
    fleet: deriveFleet(beadCounts(GRID.rows), resolved.seatCap),
    spec: resolved,
    model: l2,
    target: drawTarget(resolved.difficulty, seed),
    layout,
    candidate: STREAMS.candidate(seed, 0),
    limits: { ...BASE_LIMITS, strategy: search, ...variant.limits } as Partial<HardenLimits>,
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
  "peel_cluster:priority:blindNull:1": "50f41fc8297c7617",
  "peel_cluster:priority:blindNull:2": "c5228e5796c822c1",
  "peel_cluster:priority:default:1": "50f41fc8297c7617",
  "peel_cluster:priority:default:2": "c5228e5796c822c1",
  "peel_cluster:priority:quick32:1": "12435c5569f5118d",
  "peel_cluster:priority:quick32:2": "c5a36f3474ca7c4b",
  "peel_cluster:priority:sequential:1": "8a2be54706bed5bc",
  "peel_cluster:priority:sequential:2": "0fdd322033302516",
  "peel_cluster:priority:slack0:1": "5a6d59f387380bbe",
  "peel_cluster:priority:slack0:2": "8e733df0815ba261",
  "peel_cluster:priority:slack1:1": "5a6d59f387380bbe",
  "peel_cluster:priority:slack1:2": "87656b8764f9b7cd",
  "peel_cluster:priority:slack2:1": "2ddff75337ac261e",
  "peel_cluster:priority:slack2:2": "1afc76d1423dc02c",
  "peel_cluster:weighted:blindNull:1": "54f127760425b0ac",
  "peel_cluster:weighted:blindNull:2": "7144f558ad92912b",
  "peel_cluster:weighted:default:1": "54f127760425b0ac",
  "peel_cluster:weighted:default:2": "7144f558ad92912b",
  "peel_cluster:weighted:quick32:1": "b6b8d41f1f694c1c",
  "peel_cluster:weighted:quick32:2": "3e3e132eeeebe25b",
  "peel_cluster:weighted:sequential:1": "54f127760425b0ac",
  "peel_cluster:weighted:sequential:2": "7144f558ad92912b",
  "peel_cluster:weighted:slack0:1": "040d92352be80025",
  "peel_cluster:weighted:slack0:2": "1092dfb3c3a50db1",
  "peel_cluster:weighted:slack1:1": "040d92352be80025",
  "peel_cluster:weighted:slack1:2": "1092dfb3c3a50db1",
  "peel_cluster:weighted:slack2:1": "c70ef4938d76161f",
  "peel_cluster:weighted:slack2:2": "2586a5b3a5525dfb",
  "peel_round_robin:priority:blindNull:1": "766b4bb94eaa36c8",
  "peel_round_robin:priority:blindNull:2": "5ba24c8f0d7e3b72",
  "peel_round_robin:priority:default:1": "766b4bb94eaa36c8",
  "peel_round_robin:priority:default:2": "5ba24c8f0d7e3b72",
  "peel_round_robin:priority:quick32:1": "dc7d257ea8e6e485",
  "peel_round_robin:priority:quick32:2": "00db5075403d7f11",
  "peel_round_robin:priority:sequential:1": "7537ab91896d16d3",
  "peel_round_robin:priority:sequential:2": "754fca6b0004bada",
  "peel_round_robin:priority:slack0:1": "f2d245c8af3a535e",
  "peel_round_robin:priority:slack0:2": "71b64099ab149092",
  "peel_round_robin:priority:slack1:1": "f2d245c8af3a535e",
  "peel_round_robin:priority:slack1:2": "6377e6b7af5b0a65",
  "peel_round_robin:priority:slack2:1": "392b38c481a3f059",
  "peel_round_robin:priority:slack2:2": "a348467a2d8c2808",
  "peel_round_robin:weighted:blindNull:1": "c1b4b1d7c8824c62",
  "peel_round_robin:weighted:blindNull:2": "0abb70ccbc1820cb",
  "peel_round_robin:weighted:default:1": "c1b4b1d7c8824c62",
  "peel_round_robin:weighted:default:2": "0abb70ccbc1820cb",
  "peel_round_robin:weighted:quick32:1": "2596fbb8f63ca9db",
  "peel_round_robin:weighted:quick32:2": "16b30577522e2efb",
  "peel_round_robin:weighted:sequential:1": "b9d13e5e5b61e9e2",
  "peel_round_robin:weighted:sequential:2": "0abb70ccbc1820cb",
  "peel_round_robin:weighted:slack0:1": "999aed9ed1eb9385",
  "peel_round_robin:weighted:slack0:2": "d0e99c15173e6072",
  "peel_round_robin:weighted:slack1:1": "1b857b2e327930c8",
  "peel_round_robin:weighted:slack1:2": "06bdfa7b4508d11c",
  "peel_round_robin:weighted:slack2:1": "0d4f777537cb4704",
  "peel_round_robin:weighted:slack2:2": "55f823c1d0a10d77",
  "peel_seeded:priority:blindNull:1": "068af85be5b44e3f",
  "peel_seeded:priority:blindNull:2": "e5142467a51d0f46",
  "peel_seeded:priority:default:1": "068af85be5b44e3f",
  "peel_seeded:priority:default:2": "e5142467a51d0f46",
  "peel_seeded:priority:quick32:1": "abfdb2f8c2656c0d",
  "peel_seeded:priority:quick32:2": "6bb7681c8aab198e",
  "peel_seeded:priority:sequential:1": "ff2af7b8dc764df1",
  "peel_seeded:priority:sequential:2": "e8669e93a30d100b",
  "peel_seeded:priority:slack0:1": "0ce88e9ca2bb60c1",
  "peel_seeded:priority:slack0:2": "5998b25029694e66",
  "peel_seeded:priority:slack1:1": "69b5f9d0aca6266a",
  "peel_seeded:priority:slack1:2": "5998b25029694e66",
  "peel_seeded:priority:slack2:1": "f5fa8cd159f52353",
  "peel_seeded:priority:slack2:2": "82be7d6d3966c510",
  "peel_seeded:weighted:blindNull:1": "144ae73995e7a58d",
  "peel_seeded:weighted:blindNull:2": "9acc40e362671422",
  "peel_seeded:weighted:default:1": "144ae73995e7a58d",
  "peel_seeded:weighted:default:2": "9acc40e362671422",
  "peel_seeded:weighted:quick32:1": "afdd0720ce0b150b",
  "peel_seeded:weighted:quick32:2": "3ff66fc0356b06ea",
  "peel_seeded:weighted:sequential:1": "3b6c1edc10fa8291",
  "peel_seeded:weighted:sequential:2": "b3003dc7039e2807",
  "peel_seeded:weighted:slack0:1": "2088e76cb995a821",
  "peel_seeded:weighted:slack0:2": "ce34efe0251b2b41",
  "peel_seeded:weighted:slack1:1": "7276f91e5e543bd0",
  "peel_seeded:weighted:slack1:2": "ce34efe0251b2b41",
  "peel_seeded:weighted:slack2:1": "01f99190d3b2e148",
  "peel_seeded:weighted:slack2:2": "4c287b8c4c1b8bae",
};

const MATRIX = LAYOUTS.flatMap((layout) =>
  SEARCHES.flatMap((search) =>
    Object.keys(VARIANTS).flatMap((variant) => SEEDS.map((seed) => ({ layout, search, variant, seed }))),
  ),
);

describe("harden() characterization", () => {
  test.each(MATRIX)("$layout · $search · $variant · seed $seed", ({ layout, search, variant, seed }) => {
    const r = harden(hardenCase(layout, search, VARIANTS[variant] as Variant, seed));
    expect(digest(hardenProjection(r))).toBe(HARDEN_DIGESTS[`${layout}:${search}:${variant}:${seed}`]);
  });
});

const PRECISE_DIGESTS: Readonly<Record<string, string>> = {
  "peel_cluster:1": "395c54230daf36c2",
  "peel_cluster:2": "12be9b3a15fab34d",
  "peel_round_robin:1": "33b4ac2fddde1a1a",
  "peel_round_robin:2": "3b44b83be4f202ed",
  "peel_seeded:1": "c501d9000644c09d",
  "peel_seeded:2": "a9defb48ba5f43e4",
};

describe("preciseReadings() characterization", () => {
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
      expect(digest(precise)).toBe(PRECISE_DIGESTS[`${layout}:${seed}`]);
    },
  );
});

const ADMIT_DIGESTS: Readonly<Record<string, string>> = {
  "s17x18:colors:1": "6ab4029e4da837b7",
  "s17x18:colors:2": "6ab4029e4da837b7",
  "s17x18:colors:77": "6ab4029e4da837b7",
  "s17x18:easy:1": "0952d49004a4e918",
  "s17x18:easy:2": "0952d49004a4e918",
  "s17x18:easy:77": "0952d49004a4e918",
  "s17x18:hard:1": "0952d49004a4e918",
  "s17x18:hard:2": "0952d49004a4e918",
  "s17x18:hard:77": "0952d49004a4e918",
  "s17x18:regular:1": "0952d49004a4e918",
  "s17x18:regular:2": "0952d49004a4e918",
  "s17x18:regular:77": "0952d49004a4e918",
  "s24x28:colors:1": "885cb177ed2d56a2",
  "s24x28:colors:2": "7855e911d1ab2fd6",
  "s24x28:colors:77": "96966b086b951c27",
  "s24x28:easy:1": "a8d049ca51361d56",
  "s24x28:easy:2": "12c5af6b0ad39f9e",
  "s24x28:easy:77": "12c5af6b0ad39f9e",
  "s24x28:hard:1": "7c95ad79646642ea",
  "s24x28:hard:2": "beb50c002d3d75a1",
  "s24x28:hard:77": "7c95ad79646642ea",
  "s24x28:regular:1": "885cb177ed2d56a2",
  "s24x28:regular:2": "7855e911d1ab2fd6",
  "s24x28:regular:77": "96966b086b951c27",
  "s30x32:colors:1": "c93b498087ea5520",
  "s30x32:colors:2": "9caec4eb76273dec",
  "s30x32:colors:77": "22dd7039d988b878",
  "s30x32:easy:1": "74a7baa3101fab87",
  "s30x32:easy:2": "14c71e76190038ad",
  "s30x32:easy:77": "14c71e76190038ad",
  "s30x32:hard:1": "7e992584a898cb11",
  "s30x32:hard:2": "aba3ded44ac52722",
  "s30x32:hard:77": "7e992584a898cb11",
  "s30x32:regular:1": "84efbb0620b20147",
  "s30x32:regular:2": "fc7f70abb4b2e881",
  "s30x32:regular:77": "d7d96a3e10875a4e",
  "s38x52:colors:1": "0234f6a40b4025bb",
  "s38x52:colors:2": "d79422d7f067d6a6",
  "s38x52:colors:77": "4a02422cfc68d985",
  "s38x52:easy:1": "14dff32d7851ce0c",
  "s38x52:easy:2": "60efda36036b08ef",
  "s38x52:easy:77": "60efda36036b08ef",
  "s38x52:hard:1": "b398252fb537046a",
  "s38x52:hard:2": "52249fbde530f65a",
  "s38x52:hard:77": "b398252fb537046a",
  "s38x52:regular:1": "c25fe13bbc9e25df",
  "s38x52:regular:2": "43ef7493900aa6cb",
  "s38x52:regular:77": "f269c3f1f173458d",
};

/** testset-v3 的冻结画作（PNG 原件）做成画作件输入。 */
function testsetArtwork(file: string): InputItem {
  const content = new Uint8Array(
    readFileSync(new URL(`../../docs/research/assets/prompt-tuning/testset-v3/${file}`, import.meta.url)),
  );
  return {
    item_id: `testset-${file}`,
    product: "artwork",
    attributes: { title: file },
    content,
    media_type: "image/png",
  };
}

const ARTWORKS = {
  s17x18: "s17x18_红苹果.png",
  s24x28: "s24x28_热气球.png",
  s30x32: "s30x32_海上帆船.png",
  s38x52: "s38x52_灯塔海岸.png",
} as const;

describe("admitLevel() characterization: N and the target point", () => {
  const specs: Readonly<Record<string, SpecInput>> = {
    easy: specPreset("easy"),
    regular: specPreset("regular"),
    hard: specPreset("hard"),
    colors: { ...specPreset("regular"), structure: { ...specPreset("regular").structure, colors: [3, 16] } },
  };
  test.each(
    (Object.keys(ARTWORKS) as (keyof typeof ARTWORKS)[]).flatMap((size) =>
      Object.keys(specs).flatMap((spec) => [1, 2, 77].map((seed) => ({ size, spec, seed }))),
    ),
  )("$size · $spec · seed $seed", ({ size, spec, seed }) => {
    const art = testsetArtwork(ARTWORKS[size]);
    const outcome = admitLevel(art.content, specs[spec] as SpecInput, BigInt(seed));
    if (!outcome.ok) throw new Error(outcome.detail);
    const a = outcome.admission;
    const projection = {
      n: a.n,
      range: a.nRange,
      target: a.target,
      rows: a.artwork.rows,
      fleet: a.fleet.map((car) => `${car.color}${car.seats}`),
    };
    expect(digest(projection)).toBe(ADMIT_DIGESTS[`${size}:${spec}:${seed}`]);
  });
});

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

const MAKE_DIGESTS = {
  builds: "5c609037d30d2401",
  measurements: "2b4a42b261ab8cf9",
  picked: [8, 7],
  contents: ["aaf81c7735533794", "9cc8a58e72592ba9"],
};

describe("level_make characterization (offline)", () => {
  test("9 candidates over two waves, count 2", { timeout: 60_000 }, async () => {
    let submitted: readonly FakeSubmittedChild[] = [];
    const builds: unknown[] = [];
    const measurements: unknown[] = [];
    const play = childPlayer({});
    const run = await runMake(
      { spec: "hard", seed: 4242, candidates: 9, count: 2, config: { stop: { evaluations: 10 } } },
      testsetArtwork(ARTWORKS.s24x28),
      {
        onSubmitted: (value) => {
          submitted = value;
        },
        children: async (child) => {
          const outcome = await play(child);
          if (outcome.state === "SUCCEEDED")
            (child.type === "bead_bus2.level_build" ? builds : measurements).push(outcome.result);
          return outcome;
        },
      },
    );
    const picked = run.output.items.map((item) => Number(String(item.attributes.title).split("#")[1]));
    const contents = run.output.items.map((_, i) => digest(contentOf(run.output, i)));
    expect(submitted.filter((c) => c.type === "bead_bus2.level_build")).toHaveLength(9);
    expect({
      builds: digest(builds.map(buildProjection)),
      measurements: digest(measurements.map(measureProjection)),
      picked,
      contents,
    }).toEqual(MAKE_DIGESTS);
  });
});
