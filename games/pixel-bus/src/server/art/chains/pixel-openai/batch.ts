// 付费出图的批量（B2-0017 §4，平台批量推荐 ADR-0015 §7）：每条一个单张（一个种子一张图），种子由批量种子推出并写进条目，
// 任何一张都能用它的种子单独重跑。全部结束后平台按偏好排名，前 `recommend` 张打推荐，其余保留；有一张落成即成功。
// 参数 = 单张的旋钮（不含重放用的 `design`、`evidence`）+ 尺寸 + 必填的批量种子 + 张数 `n`。

import { defineJob, z } from "@erp4/sdk";
import { JOB_NAMESPACE } from "../../../../shared/game.ts";
import { high32, splitMix64 } from "../../../../shared/index.ts";
import type { ImageKey } from "../../../card/index.ts";
import { Seed32 } from "../../../job-schemas.ts";
import { type ChainInfo, singleParams } from "../kit.ts";
import { paidPaletteIssue } from "./palette.ts";

/** 一批至多几张（每张约 0.006 USD 的 low 图）。 */
export const BATCH_IMAGES_MAX = 20;

/** 由批量种子推出 n 个条目种子（同批量出关的做法：SplitMix64 第 i 个输出的高 32 位）。 */
export const entrySeeds = (seed: number, n: number): number[] => splitMix64(BigInt(seed), n).map(high32);

/** 一条付费单张链路的批量（由 `definePaidChain` 调用）。 */
export function paidBatch<S extends z.core.$ZodLooseShape>(
  chain: ChainInfo,
  shape: S,
  sizes: readonly string[],
  preference: string,
  what: string,
  image: ImageKey,
) {
  const params = singleParams(shape, sizes, image === "whole" ? undefined : image).extend({
    seed: Seed32.meta({ title: "随机种子", description: "用于复现每张画面的随机内容，AI 图片仍可能不同" }),
    n: z
      .int()
      .min(1)
      .max(BATCH_IMAGES_MAX)
      .default(4)
      .meta({ title: "生成数量", description: `每批 1–${BATCH_IMAGES_MAX} 张，每张使用独立的随机种子。` }),
  });
  const checked = params.superRefine((p, ctx) => {
    const values = p as { size: string; colors?: number };
    const issue = paidPaletteIssue(image, values.size, values.colors);
    if (issue) ctx.addIssue({ code: "custom", path: ["colors"], message: issue });
  });
  const own = Object.keys(params.shape).filter((key) => key !== "n" && key !== "seed");
  return defineJob({
    type: `${JOB_NAMESPACE}.${chain.key}_batch`,
    title: `${chain.title}（批量）`,
    description: `批量执行「${chain.title}」，按质量排序并推荐，保留所有成功的${what}。`,
    kind: "BATCH",
    entry_type: `${JOB_NAMESPACE}.${chain.key}`,
    select: "ALL",
    paid: true,
    ranking: { recommend: 1, preferences: { allowed: [preference], default: preference } },
    params: checked,
    examples: [{ title: "生成两张候选", params: { size: "s38x52", seed: 7, n: 2, quality: "low" } }],
    plan: (p) => {
      const given = p as Record<string, unknown> & { readonly seed: number; readonly n: number };
      const base = Object.fromEntries(own.flatMap((key) => (given[key] === undefined ? [] : [[key, given[key]]])));
      return entrySeeds(given.seed, given.n).map((seed) => ({ ...base, seed }));
    },
  });
}
