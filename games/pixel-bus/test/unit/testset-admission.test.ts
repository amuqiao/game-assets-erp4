// 冻结测试集（perf 门槛与出关金样本的输入）在当前预设下都能进出关链路：每张画按四档规格准入，N 落在当时解析出的
// 区间里，同种子同结果。只断言不变量、不锁区间与摘要——预设调了，这里随之检查，几秒内就报，不必等 `pnpm perf`。
import { readdirSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { admitLevel } from "../../src/server/index.ts";
import { specPreset } from "../../src/shared/index.ts";
import { admissiblePng, TESTSET_V3 } from "./support/testset.ts";

const FILES = readdirSync(TESTSET_V3).filter((f) => /^s\d+x\d+_.+\.png$/.test(f));
const TIERS = ["starter", "easy", "regular", "hard"] as const;

describe("testset-v3 under the current presets", () => {
  test.each(FILES)("%s admits under every tier, N inside its range, deterministically", (file) => {
    const png = admissiblePng(file);
    for (const tier of TIERS) {
      const first = admitLevel(png, specPreset(tier), 7n);
      if (!first.ok) throw new Error(`${file} ${tier}: ${first.detail}`);
      const { n, nRange } = first.admission;
      expect(n).toBeGreaterThanOrEqual(nRange[0]);
      expect(n).toBeLessThanOrEqual(nRange[1]);
      const again = admitLevel(png, specPreset(tier), 7n);
      expect(again.ok && again.admission.n).toBe(n);
    }
  });
});
