// 出画链路共用的平台子 Job：类型名与结果的严格读取（ADR-0019）。
import { z } from "@erp4/sdk";

/** 平台的文本生成子 Job 类型（ADR-0019 §8–§15）。 */
export const TEXTS_GENERATE = "texts.generate";
/** 平台的生图子 Job 类型（ADR-0019）。 */
export const IMAGES_GENERATE = "images.generate";

/** `texts.generate` 的结果（ADR-0019 §9）：本游戏严格读取，形状不对是平台违约，不是悄悄跳过。 */
export const TextsResult = z.strictObject({
  text: z.string(),
  output: z.unknown(),
  model: z.string(),
  finish: z.literal("COMPLETED"),
  usage: z
    .strictObject({
      input_tokens: z.int().min(0),
      cached_input_tokens: z.int().min(0),
      output_tokens: z.int().min(0),
      reasoning_tokens: z.int().min(0),
    })
    .nullable(),
});
