import { choice, defineJob, itemRef, z } from "@erp4/sdk";
import { crop, invalidFrame, processSamples } from "../../../../shared/artwork/crop.ts";
import { WORK_SIDE } from "../../../../shared/artwork/limits.ts";
import { ART_CELLS_MAX, ART_SIZES, resolveArtSize } from "../../../../shared/artwork/sizes.ts";
import { JOB_NAMESPACE } from "../../../../shared/game.ts";
import { ART_TITLE_MAX } from "../../../job-schemas.ts";
import { derivedUsage, USAGES, type Usage } from "../../../usage.ts";
import { IMPORT_BATCH_MAX } from "../../archive.ts";
import { step } from "../../report-parts.ts";
import { type ChainInfo, finishSingle } from "../kit.ts";
import { frame, imageParam, readImage } from "./crop.ts";

export const PROCESS: ChainInfo = { key: "art_process", title: "拼豆取景", version: 2, source_kind: "cropped" };
const side = z.int().min(1).max(WORK_SIDE);
const sampleInput = z
  .strictObject({
    width: side,
    height: side,
    rgba: z.base64().max(Math.ceil((ART_CELLS_MAX * 4) / 3) * 4),
  })
  .meta({ title: "本地取景样本", description: "工作图宽高及按格中心采样的原始 RGBA8，按行排列，Base64 编码。" });
function checkResult(rows: string[], expected: string[] | undefined) {
  return expected && (expected.length !== rows.length || expected.some((row, i) => row !== rows[i]))
    ? "预览和生产的格阵不一致，请重新打开原图核对"
    : undefined;
}
const params = z
  .strictObject({
    painting: itemRef("source_artwork")
      .min(1)
      .optional()
      .meta({ title: "画作", description: "与关卡画作、外部 PNG、本地取景样本互斥。" }),
    parent: itemRef("artwork")
      .min(1)
      .optional()
      .meta({ title: "关卡画作", description: "按原格取景，新件继承原件用途。" }),
    image: imageParam.optional(),
    samples: sampleInput.optional(),
    expected_rows: z
      .array(z.string().max(Math.max(...ART_SIZES.map((s) => s.width))))
      .max(Math.max(...ART_SIZES.map((s) => s.height)))
      .optional()
      .meta({ title: "预览格阵", description: "逐格复核，不能替代原料。" }),
    area: z
      .strictObject({ x: z.int().min(0), y: z.int().min(0), width: z.int().positive(), height: z.int().positive() })
      .optional()
      .meta({
        title: "预裁剪区域",
        description: "源文件像素坐标。引用库存时按此范围换算取景坐标，外部图已预裁，仅记录来源。",
      }),
    source: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .optional()
      .meta({ title: "外部来源与授权", description: "外部 PNG 或本地样本必填。" }),
    title: z.string().trim().min(1).max(ART_TITLE_MAX).meta({ title: "新画作名称" }),
    usage: choice(USAGES)
      .optional()
      .meta({ title: "用途", description: "默认继承原件用途。未登记原件或未声明用途只可实验。" }),
    ...frame,
  })
  .superRefine((p, c) => {
    const invalid = (key: string, message: string) => c.addIssue({ code: "custom", path: [key], message });
    if ([p.painting, p.parent, p.image, p.samples].filter((v) => v !== undefined).length !== 1)
      invalid("image", "画作、关卡画作、外部 PNG、本地样本必须且只能选择一种");
    if ((p.image !== undefined || p.samples !== undefined) !== (p.source !== undefined))
      invalid("source", "仅外部原图必须填写来源与授权");
    if (p.parent !== undefined && (p.map || p.usage !== undefined))
      invalid("parent", "关卡画作只能按原格加工，自动继承用途，请勿指定用途或映射");
    if (p.source && p.usage && p.usage !== "experiment")
      invalid("usage", "本地取景只供实验，其他用途请先登记并审核母版");
    if (!p.map && p.scale !== 1) invalid("scale", "逐格取景要求每格 1 像素");
    const issue = invalidFrame(p);
    if (issue) return invalid("size", issue);
    const { width, height } = resolveArtSize(p.size, p.composition);
    if (
      p.area &&
      (p.parent || p.painting) &&
      (p.x + width * p.scale > p.area.width || p.y + height * p.scale > p.area.height)
    )
      return invalid("area", "取景超出预裁剪区域");
    if (p.samples && (p.x + width * p.scale > p.samples.width || p.y + height * p.scale > p.samples.height))
      return invalid("samples", "取景超出工作图");
    if (p.samples || p.image !== undefined) {
      const result = externalCrop(p);
      if (typeof result === "string") return invalid(p.samples ? "samples" : "image", result);
      if (result.problems.length) return invalid("size", result.problems.join("；"));
      const mismatch = checkResult(result.rows, p.expected_rows);
      if (mismatch) invalid("expected_rows", mismatch);
    }
  });
function externalCrop(p: z.output<typeof params>) {
  if (p.samples) return processSamples(Buffer.from(p.samples.rgba, "base64"), p);
  if (!p.image) return "缺少外部原图";
  const image = readImage(Buffer.from(p.image, "base64"));
  return typeof image === "string" ? image : crop(image, p);
}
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
    let origin: string, dimensions: string, result: ReturnType<typeof crop>;
    let usage: Usage = "experiment";
    if (p.source !== undefined) {
      origin = p.source;
      if (p.samples) {
        dimensions = `工作图 ${p.samples.width}×${p.samples.height}（本地采样）`;
        result = externalCrop(p);
      } else {
        if (!p.image) return ctx.fail(error, "缺少外部原图");
        const image = readImage(Buffer.from(p.image, "base64"));
        if (typeof image === "string") return ctx.fail(error, image);
        dimensions = `工作图 ${image.width}×${image.height}`;
        result = crop(image, p);
      }
    } else {
      const item = await ctx.readInput(role);
      origin = `${role} · ${item.item_id}`;
      const original =
        role === "painting" && item.attributes.usage === undefined ? "experiment" : item.attributes.usage;
      if (typeof original !== "string" || !Object.hasOwn(USAGES, original)) return ctx.fail(error, "原件用途无效");
      const allowed = derivedUsage(original as Usage, p.usage, "关卡画作");
      if ("problem" in allowed) return ctx.fail(error, allowed.problem);
      usage = allowed.usage;
      const image = readImage(item.content);
      if (typeof image === "string") return ctx.fail(error, image);
      dimensions = `原图 ${image.width}×${image.height}`;
      if (p.area && (p.area.x + p.area.width > image.width || p.area.y + p.area.height > image.height))
        return ctx.fail(error, "预裁剪区域超出原件");
      result = crop(image, { ...p, x: p.x + (p.area?.x ?? 0), y: p.y + (p.area?.y ?? 0) });
    }
    if (typeof result === "string") return ctx.fail(error, result);
    if (result.problems.length) return ctx.fail(error, result.problems.join("；"));
    const mismatch = checkResult(result.rows, p.expected_rows);
    if (mismatch) return ctx.fail(error, mismatch);
    if (p.area) dimensions += `，预裁剪 (${p.area.x}, ${p.area.y}) ${p.area.width}×${p.area.height}`;
    const { width, height } = resolveArtSize(p.size, p.composition);
    const sampling = p.map ? `中心采样映射，每格 ${p.scale} 像素` : "逐格原色";
    const detail = `${dimensions}，框内左上角 (${p.x}, ${p.y})，取 ${width * p.scale}×${height * p.scale}，${sampling}，${p.merge ? `合色上限 ${p.limit ?? resolveArtSize(p.size, p.composition).colors.max}` : "不合色"}，修整 ${p.edits?.length ?? 0} 格`;
    return finishSingle(
      ctx,
      PROCESS,
      p,
      ctx.seed(),
      {
        title: p.title,
        grid: { width, height, rows: result.rows },
        usage,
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
