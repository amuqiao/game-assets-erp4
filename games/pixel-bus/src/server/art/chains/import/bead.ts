// 单张交接 PNG。来源在参数解析时绑定，受理、重试、执行与落件共用平台的物料引用。
import { createHash } from "node:crypto";
import { choice, defineJob, itemRef, z } from "@erp4/sdk";
import { readPngTrace } from "@erp4/sdk/png/trace";
import { JOB_NAMESPACE } from "../../../../shared/game.ts";
import { sizeOf } from "../../../../shared/sizes.ts";
import { ART_TITLE_MAX } from "../../../job-schemas.ts";
import { readArtworkPng } from "../../artwork-file.ts";
import { step } from "../../report-parts.ts";
import { ART_SIZES, IMPORT_COMPOSITION, resolveArtSize } from "../../sizes.ts";
import { type ChainInfo, finishSingle } from "../kit.ts";

export const BEAD: ChainInfo = { key: "art_bead_import", title: "导入拼豆成品", version: 1, source_kind: "imported" };
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const key = z.string().trim().min(1).max(96);
const dimensions = { width: z.int().positive().max(256), height: z.int().positive().max(256) };
const rect = z.strictObject({
  x: z.int().nonnegative(),
  y: z.int().nonnegative(),
  width: z.int().positive(),
  height: z.int().positive(),
});
const trace = z.strictObject({
  format: z.literal("bead-output@1"),
  source: z.strictObject({ id: z.uuid(), sha256: sha }),
  sha256: sha,
  revision: key,
  digest: sha,
  engine: key,
  recipe: key,
  frame: rect,
  board: z.strictObject(dimensions),
  selection: rect.optional(),
  parent: z.strictObject({ revision: key, digest: sha }).optional(),
  settings: z.strictObject({
    fit: z.enum(["cover", "contain", "stretch"]),
    maxColors: z.int().min(1).max(512),
    outline: z.number().min(0).max(100),
    options: z
      .strictObject({
        sampling: z.enum(["area", "linear"]),
        distance: z.enum(["lab", "ciede2000"]),
        dither: z.boolean(),
      })
      .optional(),
  }),
});
function read(image: string) {
  if (image.length > Math.ceil((512 * 1024) / 3) * 4) throw Error("成品文件过大");
  const bytes = Buffer.from(image, "base64");
  const { metadata, content } = readPngTrace(bytes);
  const parsed = trace.safeParse(metadata);
  if (!parsed.success) throw Error("请导入含来源记录的拼豆成品 PNG");
  const t = parsed.data;
  if (createHash("sha256").update(content).digest("hex") !== t.sha256) throw Error("成品 PNG 内容与来源记录不一致");
  const header = new DataView(content.buffer, content.byteOffset, content.length);
  const size = sizeOf(header.getUint32(16), header.getUint32(20));
  if (!size) throw Error("成品尺寸不在游戏登记画幅中");
  const box = t.selection ?? { x: 0, y: 0, ...t.board };
  if (
    (t.selection && !t.parent) ||
    box.x + box.width > t.board.width ||
    box.y + box.height > t.board.height ||
    box.width !== size.width ||
    box.height !== size.height
  )
    throw Error("成品选区与网格不一致");
  return { t, size, bytes };
}

const params = z
  .strictObject({
    image: z
      .string()
      .min(1)
      .max(Math.ceil((512 * 1024) / 3) * 4)
      .base64()
      .meta({
        title: "成品 PNG",
        description: "从已采用的画作下载带来源 PNG，用拼豆引擎导出原格 PNG。自动识别来源和尺寸，不会再次改色。",
        contentEncoding: "base64",
        contentMediaType: "image/png",
      }),
    title: z
      .string()
      .trim()
      .min(1)
      .max(ART_TITLE_MAX)
      .optional()
      .meta({ title: "成品名称", description: "留空沿用画作名" }),
    composition: choice(IMPORT_COMPOSITION).default("PRESET").meta({ title: "构图" }),
    painting: itemRef("source_artwork").optional().meta({ title: "来源画作", readOnly: true }),
    size: choice(Object.fromEntries(ART_SIZES.map((s) => [s.key, s.title])))
      .optional()
      .meta({ title: "成品尺寸", readOnly: true }),
  })
  .check((ctx) => {
    const p = ctx.value;
    try {
      const { t, size } = read(p.image);
      if (p.painting !== undefined && p.painting !== t.source.id)
        ctx.issues.push({ code: "custom", input: p.image, path: ["image"], message: "来源画作与 PNG 不一致" });
      if (p.size !== undefined && p.size !== size.key)
        ctx.issues.push({ code: "custom", input: p.image, path: ["image"], message: "指定尺寸与 PNG 不一致" });
      ctx.value = { ...p, painting: t.source.id, size: size.key };
    } catch (error) {
      ctx.issues.push({
        code: "custom",
        input: p.image,
        path: ["image"],
        message: error instanceof Error ? error.message : "成品无法读取",
      });
    }
  })
  .meta({ "x-png-source-product": "source_artwork" });

export const artBeadImport = defineJob({
  type: `${JOB_NAMESPACE}.${BEAD.key}`,
  title: BEAD.title,
  description: "读取图片自带的来源与加工记录，逐格验收后生成独立待审的关卡画作。",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "artwork",
  inputs: ["painting"],
  max_items: 1,
  errors: ["PIXEL_BUS_ARTWORK_NOT_ADMITTED"],
  timeout_ms: 60_000,
  params,
  async execute(ctx, p) {
    const { t, size, bytes } = read(p.image);
    const result = readArtworkPng(bytes);
    if ("problems" in result) return ctx.fail("PIXEL_BUS_ARTWORK_NOT_ADMITTED", result.problems.join("；"));
    const grid = result.grid;
    const source = await ctx.readInput("painting");
    if (source.item_id !== t.source.id || source.sha256 !== t.source.sha256 || source.product !== "source_artwork")
      return ctx.fail("PIXEL_BUS_ARTWORK_NOT_ADMITTED", "来源画作与登记原件不一致");
    const { x, y, width, height } = t.frame;
    if (x + width > Number(source.attributes.width) || y + height > Number(source.attributes.height))
      return ctx.fail("PIXEL_BUS_ARTWORK_NOT_ADMITTED", "取景超出来源画作范围");
    const title = p.title ?? String(source.attributes.name).slice(0, ART_TITLE_MAX);
    const area = t.selection;
    const output = finishSingle(
      ctx,
      BEAD,
      { size: size.key, composition: p.composition },
      ctx.seed(),
      {
        title,
        grid,
        exact: true,
        fidelity: null,
        detail: "按成品原格验收，未重新采样或合色",
      },
      {
        before: [
          step(
            "拼豆加工记录",
            `${t.recipe} · 工作画板 ${t.board.width}×${t.board.height} → ${resolveArtSize(size.key).title}`,
            [
              {
                kind: "LIST",
                title: "图片自带记录",
                entries: [
                  `来源画作 ${source.item_id} · ${source.sha256}`,
                  `原图取景 (${x}, ${y}) ${width}×${height} 像素`,
                  area ? `成品选区 (${area.x}, ${area.y}) ${area.width}×${area.height} 格` : "使用整个工作画板",
                  `配方版本 ${t.engine} · ${JSON.stringify(t.settings)}`,
                  ...(t.parent ? [`父稿 ${t.parent.revision} · ${t.parent.digest}`] : []),
                  `成品修订 ${t.revision} · ${t.digest}`,
                ],
              },
            ],
          ),
        ],
      },
    );
    return { ...output, items: output.items.map((item) => ({ ...item, content: { ...item.content, bytes } })) };
  },
});
