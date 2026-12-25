// 单张原图购买由平台生图子任务记账，实验与正式生产共享停止条件。
import { type OrchestrationContext, z } from "@erp4/sdk";
import { IMAGES_GENERATE } from "../jobs.ts";
import type { ArtSize } from "../sizes.ts";

/** 花费不明或熔断：失败不可重试（ADR-0019 §4）。 */
const PURCHASE_STOPPERS = new Set(["COST_UNKNOWN", "IMAGE_PURCHASE_HALTED"]);
/** `images.generate` 的结果：证据与实际调用的模型；形状不对是平台违约。 */
const ImagesResult = z.strictObject({ evidence_id: z.string(), model: z.string() });

/** 生图子 Job 的调用键。 */
const IMAGE_KEY = "image";

export interface ImageAsk {
  readonly prompt: string;
  readonly background: "opaque" | "transparent";
  readonly references?: readonly { readonly sha256: string }[];
}

/** 一个可选的 `images.generate` 子 Job；买不到时按失败码失败（花费不明或熔断不可重试）。 */
export async function buyImage<P>(
  ctx: OrchestrationContext<P>,
  params: { readonly quality: "low" | "medium" | "high" },
  size: ArtSize,
  ask: ImageAsk | null,
): Promise<{ id: string; model: string }> {
  if (ask === null) throw new Error("an image is bought only with a prompt");
  await ctx.submitChild(
    IMAGE_KEY,
    IMAGES_GENERATE,
    {
      prompt: ask.prompt,
      size: size.canvas,
      quality: params.quality,
      background: ask.background,
      ...(ask.references === undefined ? {} : { references: ask.references }),
    },
    { required: false },
  );
  const child = (await ctx.awaitChildren([IMAGE_KEY])).children[IMAGE_KEY];
  if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${IMAGE_KEY}`);
  if (child.state !== "SUCCEEDED")
    return ctx.fail(
      PURCHASE_STOPPERS.has(child.code) ? "IMAGE_PURCHASE_HALTED" : "PIXEL_BUS_NO_CANDIDATE",
      `生图失败（${child.code}）`,
    );
  const { evidence_id, model } = ImagesResult.parse(child.result);
  return { id: evidence_id, model };
}
