// 付费出图的批量（B2-0017 §4，平台批量推荐 ADR-0015 §7）：每条一个单张（一个种子一张图），种子由批量种子推出并写进条目，
// 任何一张都能用它的种子单独重跑。全部结束后平台按偏好排名，前 `recommend` 张打推荐，其余保留；有一张落成即成功。
// 参数 = 单张的旋钮（不含重放用的 `story`、`evidence`）+ 尺寸 + 必填的批量种子 + 张数 `n`。
import { defineJob, z } from "@erp4/sdk";
import { high32, splitMix64 } from "../../../../shared/index.ts";
import { Seed32 } from "../../../job-schemas.ts";
import { BACKDROP_LOSS, PICTURE_LOSS, SPRITE_LOSS } from "../../preferences.ts";
import { type ChainInfo, singleParams } from "../kit.ts";
import { BACKDROP_SHAPE, BACKDROP_SIZES, OPENAI_BACKDROP } from "./backdrop.ts";
import { PAID_SHAPE } from "./orchestrate.ts";
import { PIXEL_OPENAI, PIXEL_OPENAI_SIZES } from "./pixel-art.ts";
import { OPENAI_SPRITE_ASSET, SPRITE_SHAPE, SPRITE_SIZES } from "./sprite-openai.ts";

/** 一批至多几张（每张约 0.006 USD 的 low 图）。 */
export const BATCH_IMAGES_MAX = 20;

/** 由批量种子推出 n 个条目种子（同批量出关的做法：SplitMix64 第 i 个输出的高 32 位）。 */
export const entrySeeds = (seed: number, n: number): number[] => splitMix64(BigInt(seed), n).map(high32);

function paidBatch<S extends z.core.$ZodLooseShape>(
  chain: ChainInfo,
  shape: S,
  sizes: readonly string[],
  preference: string,
  what: string,
) {
  const params = singleParams(shape, sizes).extend({
    seed: Seed32.meta({ title: "批量种子", description: "推出每一张的种子，重新提交得到同样的卡" }),
    n: z
      .int()
      .min(1)
      .max(BATCH_IMAGES_MAX)
      .default(4)
      .meta({ title: "张数", description: `出几张（1–${BATCH_IMAGES_MAX}），每张一个种子、一个单张 Job` }),
  });
  const own = Object.keys(params.shape).filter((key) => key !== "n" && key !== "seed");
  return defineJob({
    type: `bead_bus2.${chain.key}_batch`,
    title: `${chain.title}（批量）`,
    description: `每张一个种子、一个「${chain.title}」单张；全部结束后按偏好排名，前几张${what}打推荐，其余保留；有一张落成即成功。付费（每张约 0.006 USD）`,
    kind: "BATCH",
    entry_type: `bead_bus2.${chain.key}`,
    select: "ALL",
    paid: true,
    ranking: { recommend: 1, preferences: { allowed: [preference], default: preference } },
    params,
    plan: (p) => {
      const given = p as Record<string, unknown> & { readonly seed: number; readonly n: number };
      const base = Object.fromEntries(own.flatMap((key) => (given[key] === undefined ? [] : [[key, given[key]]])));
      return entrySeeds(given.seed, given.n).map((seed) => ({ ...base, seed }));
    },
  });
}

export const artPixelOpenaiBatch = paidBatch(PIXEL_OPENAI, PAID_SHAPE, PIXEL_OPENAI_SIZES, PICTURE_LOSS.id, "画作");
export const spriteOpenaiBatch = paidBatch(OPENAI_SPRITE_ASSET, SPRITE_SHAPE, SPRITE_SIZES, SPRITE_LOSS.id, "角色件");
export const backdropOpenaiBatch = paidBatch(
  OPENAI_BACKDROP,
  BACKDROP_SHAPE,
  BACKDROP_SIZES,
  BACKDROP_LOSS.id,
  "背景件",
);
