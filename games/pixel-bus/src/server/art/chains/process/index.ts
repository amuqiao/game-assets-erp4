import { choice, defineJob, itemRef, z } from "@erp4/sdk";
import { JOB_NAMESPACE } from "../../../../shared/game.ts";
import { ART_TITLE_MAX } from "../../../job-schemas.ts";
import { USAGES, type Usage } from "../../../usage.ts";
import { IMPORT_BATCH_MAX } from "../../archive.ts";
import { step } from "../../report-parts.ts";
import { resolveArtSize } from "../../sizes.ts";
import { type ChainInfo, finishSingle } from "../kit.ts";
import { crop, frame, imageParam, invalidFrame, readImage } from "./crop.ts";

export const PROCESS: ChainInfo = { key: "art_process", title: "拼豆取景", version: 1, source_kind: "cropped" };
const params = z
  .strictObject({
    painting: itemRef("source_artwork")
      .min(1)
      .optional()
      .meta({ title: "画作", description: "画作、关卡画作、外部原图三选一。" }),
    parent: itemRef("artwork")
      .min(1)
      .optional()
      .meta({ title: "关卡画作", description: "按原格取景，新件继承原件用途。" }),
    image: imageParam.optional(),
    source: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .optional()
      .meta({ title: "外部来源与授权", description: "仅在直接提供外部 PNG 时填写。" }),
    title: z.string().trim().min(1).max(ART_TITLE_MAX).meta({ title: "新画作名称" }),
    usage: choice(USAGES).optional().meta({ title: "用途", description: "关卡画作继承原用途，其他默认正式制作。" }),
    ...frame,
  })
  .superRefine((p, c) => {
    const invalid = (key: string, message: string) => c.addIssue({ code: "custom", path: [key], message });
    if ([p.painting, p.parent, p.image].filter((v) => v !== undefined).length !== 1)
      invalid("image", "画作、关卡画作、外部 PNG 必须且只能选择一种");
    if ((p.image !== undefined) !== (p.source !== undefined)) invalid("source", "仅外部原图必须填写来源与授权");
    if (p.parent !== undefined && (p.map || p.usage !== undefined))
      invalid("parent", "关卡画作只能按原格加工，自动继承用途，请勿指定用途或映射");
    if (!p.map && p.scale !== 1) invalid("scale", "逐格取景要求每格 1 像素");
    const issue = invalidFrame(p);
    if (issue) return invalid("size", issue);
    if (p.image !== undefined) {
      const image = readImage(Buffer.from(p.image, "base64"));
      const result = typeof image === "string" ? image : crop(image, p);
      if (typeof result === "string") invalid("image", result);
      else if (result.problems.length) invalid("image", result.problems.join("；"));
    }
  });
const error = "PIXEL_BUS_ARTWORK_NOT_ADMITTED";
export const artProcess = defineJob({
  type: `${JOB_NAMESPACE}.${PROCESS.key}`,
  title: PROCESS.title,
  description: "从已采用的画作、关卡画作或外部 PNG 取景，另存为待审核关卡画作。可先在拼豆工作台预览。",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "artwork",
  inputs: ["painting", "parent"],
  max_items: 1,
  timeout_ms: 60000,
  errors: [error],
  params,
  async execute(ctx, p) {
    const role = p.parent !== undefined ? "parent" : "painting";
    let bytes: Uint8Array, origin: string;
    let usage: unknown = p.usage ?? "production";
    if (p.image !== undefined && p.source !== undefined) {
      bytes = Buffer.from(p.image, "base64");
      origin = p.source;
    } else {
      const item = await ctx.readInput(role);
      bytes = item.content;
      origin = `${role} · ${item.item_id}`;
      if (role === "parent") usage = item.attributes.usage;
    }
    const image = readImage(bytes);
    if (typeof image === "string") return ctx.fail(error, image);
    const result = crop(image, p);
    if (typeof result === "string") return ctx.fail(error, result);
    if (result.problems.length) return ctx.fail(error, result.problems.join("；"));
    if (typeof usage !== "string" || !Object.hasOwn(USAGES, usage)) return ctx.fail(error, "原关卡画作用途无效");
    const { width, height } = resolveArtSize(p.size, p.composition);
    const sampling = p.map ? `中心采样映射，每格 ${p.scale} 像素` : "逐格原色";
    const detail = `原图 ${image.width}×${image.height}，左上角 (${p.x}, ${p.y})，取 ${width * p.scale}×${height * p.scale}，${sampling}，${p.merge ? `合色上限 ${p.limit ?? resolveArtSize(p.size, p.composition).colors.max}` : "不合色"}，修整 ${p.edits?.length ?? 0} 格`;
    return finishSingle(
      ctx,
      PROCESS,
      p,
      ctx.seed(),
      {
        title: p.title,
        grid: { width, height, rows: result.rows },
        usage: usage as Usage,
        exact: true,
        fidelity: null,
        detail,
      },
      {
        before: [
          step("取景", detail, [
            {
              kind: "LIST",
              title: "原料与合色",
              entries: [origin, ...result.merges],
            },
          ]),
        ],
      },
    );
  },
});
export const artProcessBatch = defineJob({
  type: `${artProcess.type}_batch`,
  title: "拼豆取景（批量）",
  description: "每个取景框单独生成一件，允许同一母版选不同画幅。",
  kind: "BATCH",
  entry_type: artProcess.type,
  select: "ALL",
  params: z.strictObject({ entries: z.array(params).min(1).max(IMPORT_BATCH_MAX).meta({ title: "取景清单" }) }),
  plan: ({ entries }) => entries,
});
