// 外部工具写在成品 PNG 里的加工记录（B2-0020）。只核对文件自洽并写进报告，不绑定库存件，也不作真实性证明。
import { createHash } from "node:crypto";
import { type ReportBlock, z } from "@erp4/sdk";
import { hasPngTrace, readPngTrace } from "@erp4/sdk/png/trace";
import { step } from "../../report-parts.ts";

const sha = z.string().regex(/^[a-f0-9]{64}$/);
const key = z.string().trim().min(1).max(96);
const board = z.strictObject({ width: z.int().min(1).max(256), height: z.int().min(1).max(256) });
const rect = z.strictObject({
  x: z.int().min(0),
  y: z.int().min(0),
  width: z.int().min(1).max(16384),
  height: z.int().min(1).max(16384),
});
const Trace = z.strictObject({
  format: z.literal("bead-output@1"),
  source: z.strictObject({ id: key, sha256: sha }),
  sha256: sha,
  revision: key,
  digest: sha,
  engine: key,
  recipe: key,
  frame: rect,
  board,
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
export type BeadOutput = z.output<typeof Trace>;

/** 成品自带的加工记录，没有标记时为 null。标记损坏、版本未知或与图片不符时抛出可直接给人看的原因。 */
export function readBeadOutput(png: Uint8Array, size: { width: number; height: number }): BeadOutput | null {
  if (!hasPngTrace(png)) return null;
  const { metadata, content } = readPngTrace(png);
  const parsed = Trace.safeParse(metadata);
  if (!parsed.success) throw new Error("来源记录不是可识别的成品记录，请重新导出原格 PNG");
  const t = parsed.data;
  if (createHash("sha256").update(content).digest("hex") !== t.sha256) throw new Error("PNG 内容与来源记录不一致");
  const area = t.selection ?? { x: 0, y: 0, ...t.board };
  if (
    area.x + area.width > t.board.width ||
    area.y + area.height > t.board.height ||
    area.width !== size.width ||
    area.height !== size.height
  )
    throw new Error("来源记录的成品选区与图片尺寸不一致");
  return t;
}

/** 报告里的加工记录一步。 */
export function traceStep(t: BeadOutput): ReportBlock {
  const { frame, selection } = t;
  return step("外部加工记录", `${t.recipe} · 工作画板 ${t.board.width}×${t.board.height}`, [
    {
      kind: "LIST",
      title: "图片自带记录（外部工具自报）",
      entries: [
        `原图 ${t.source.id} · ${t.source.sha256}`,
        `原图取景 (${frame.x}, ${frame.y}) ${frame.width}×${frame.height} 像素`,
        selection
          ? `成品选区 (${selection.x}, ${selection.y}) ${selection.width}×${selection.height} 格`
          : "使用整个工作画板",
        `配方版本 ${t.engine} · ${JSON.stringify(t.settings)}`,
        ...(t.parent ? [`父稿 ${t.parent.revision} · ${t.parent.digest}`] : []),
        `成品修订 ${t.revision} · ${t.digest}`,
      ],
    },
  ]);
}
