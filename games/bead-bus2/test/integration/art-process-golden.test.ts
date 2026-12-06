// 加工的特征测试（ADR-0027 §9.4、B2-0005 §4.3）：固定「原图 → 全部链路交出的候选与回环记录」的计算输出，供加工重构逐例比对。
// 期望摘要按「画面模型与各条链路的 key@版本」为键存：改了输出而版本没加，摘要不符即失败；加了版本而没重录期望，键不存在也失败。
// 摘要 = 规范 JSON 的 sha256 前 16 位；投影只取计算输出（网格、步骤、读数、判定、回环每步），与报告措辞和字段改名无关。
// 加工设置写成字面量、不读默认值（默认是可调参数，调了不该让摘要失效）。38×52 一张要跑几秒，所以放 integration。
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  type Assessment,
  artSizeByKey,
  assessImage,
  canonicalJson,
  PICTURE_MODEL,
  PROCESS_PLANS,
  type ProcessSettings,
} from "../../src/server/index.ts";

const digest = (value: unknown): string => createHash("sha256").update(canonicalJson(value)).digest("hex").slice(0, 16);
const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../fixtures/artworks/${name}`, import.meta.url)));

/** 四条链路：无固定步骤、补线、补线 → 拆块、补线 → 明暗；回环试全部七个工序。 */
const CHAINS = ["base", "lines", "split", "shade"] as const;
const settings = (seed: number): ProcessSettings => ({
  plans: CHAINS,
  loop_strategies: [
    "close_lines",
    "split_large",
    "shade_regions",
    "ground_band",
    "scatter_patches",
    "frame_border",
    "stripe_pattern",
  ],
  variants: 2,
  loop_steps: 2,
  loop_candidates: 3,
  loop_keep: 2,
  seed,
  image: 0,
});

/** 版本键：画面模型与各条链路的 key@版本（不带表名，表改名不影响）。 */
const VERSIONS = [
  `${PICTURE_MODEL.key}@${PICTURE_MODEL.version}`,
  ...CHAINS.map((k) => `${k}@${PROCESS_PLANS.get(k).version}`),
].join(" ");

const rows = (g: { rows: readonly string[] } | null) => (g === null ? null : g.rows.join("/"));

function project(a: Assessment) {
  return {
    processed: a.processed.map((c) => ({
      chain: c.plan,
      variant: c.variant,
      rank: c.rank,
      seed: c.seed,
      steps: c.steps.map((s) => [s.key, s.version, s.source, s.changed, s.seed, s.loss, s.note]),
      stop: c.stop,
      grid: rows(c.grid),
      changed: c.changed,
      fidelity: c.fidelity,
      duplicate_of: c.duplicate_of,
      problems: c.problems,
      loss: c.loss,
      hit: c.hit,
      values: c.values,
    })),
    chains: a.chains.map((c) => ({
      chain: c.plan,
      variant: c.variant,
      seed: c.seed,
      stop: c.stop,
      start_loss: c.start_loss,
      rounds: c.rounds.map((r) => ({
        step: r.step,
        screened: r.screened,
        finalists: r.finalists.map((f) => [
          f.parent,
          f.key,
          f.version,
          f.changed,
          f.quick_loss,
          f.loss,
          f.improved,
          f.kept,
        ]),
      })),
    })),
  };
}

const CASES = [
  { name: "subject-strawberry-17x18.png", size: "s17x18", seed: 1 },
  { name: "scene-snowman-24x28.png", size: "s24x28", seed: 2 },
  { name: "scene-island-38x52.png", size: "s38x52", seed: 3 },
] as const;

/** 期望摘要：版本键 → 用例 → 摘要。录自加工重构前的代码。 */
const EXPECTED: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "p3@1 base@1 lines@1 split@1 shade@1": {
    "subject-strawberry-17x18.png": "6074925b12abbf03",
    "scene-snowman-24x28.png": "9eb5ca4bf321edfc",
    "scene-island-38x52.png": "94d38a100fdff39f",
  },
};

describe("art process golden", () => {
  test.each(CASES)("$name: candidates and loop records match the recorded digest", ({ name, size, seed }) => {
    const a = assessImage(fixture(name), artSizeByKey(size), settings(seed));
    const got = digest(project(a));
    expect(a.processed.length).toBeGreaterThan(0);
    // 覆盖到回环：至少一条链路走了回环步（否则摘要守不住回环）。
    if (size !== "s17x18") expect(a.chains.some((c) => c.rounds.length > 0)).toBe(true);
    expect({ key: VERSIONS, digest: got }).toEqual({ key: VERSIONS, digest: EXPECTED[VERSIONS]?.[name] });
  });
});
