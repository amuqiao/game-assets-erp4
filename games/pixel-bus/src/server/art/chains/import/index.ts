// 正式画作的唯一入口（B2-0020）：外部工具画好的成品 PNG，一格一像素。只核对，不改尺寸、不合色、不补格。

import { choice, defineJob, type GameContext, z } from "@erp4/sdk";
import { decodePng, PngError } from "@erp4/sdk/png";
import { JOB_NAMESPACE } from "../../../../shared/game.ts";
import { SIZE_PRESETS, type SizeKey, sizeOf } from "../../../../shared/sizes.ts";
import { ART_TITLE_MAX } from "../../../job-schemas.ts";
import { admissionChecks, failedChecks, gridStats } from "../../admission.ts";
import { readArtworkImage } from "../../artwork-file.ts";
import type { Grid } from "../../image.ts";
import { step } from "../../report-parts.ts";
import { ART_SIZES, IMPORT_COMPOSITION, type ImportComposition, resolveArtSize } from "../../sizes.ts";
import { type ChainInfo, finishSingle } from "../kit.ts";
import { type BeadOutput, readBeadOutput, traceStep } from "./trace.ts";

export const IMPORT: ChainInfo = {
  key: "art_import",
  title: "导入关卡画作",
  version: 9,
  source_kind: "imported",
};

/** 单张上限（PNG 字节）：成品每格一像素，正常只有几 KB。 */
export const IMPORT_PNG_MAX = 512 * 1024;
const BASE64_MAX = Math.ceil(IMPORT_PNG_MAX / 3) * 4;
/** 一批至多几张。 */
export const IMPORT_BATCH_MAX = 20;

interface Finished {
  readonly size: SizeKey;
  readonly grid: Grid;
  readonly trace: BeadOutput | null;
}

/** 读出成品的尺寸、原格与自带记录，并按共用准入判据核对；不能用时返回原因。受理与执行用同一份判断。 */
function readFinished(image: string, composition: ImportComposition): Finished | string {
  const bytes = Uint8Array.from(Buffer.from(image, "base64"));
  if (bytes.length > IMPORT_PNG_MAX) return `图片超过 ${IMPORT_PNG_MAX / 1024} KB`;
  let decoded: ReturnType<typeof decodePng>;
  try {
    decoded = decodePng(bytes);
  } catch (error) {
    if (error instanceof PngError) return `不是可读的 PNG（${error.code}）：${error.message}`;
    throw error;
  }
  const preset = sizeOf(decoded.width, decoded.height);
  if (preset === null)
    return `图片是 ${decoded.width}×${decoded.height}，只接受 ${SIZE_PRESETS.map((s) => `${s.width}×${s.height}`).join("、")}，一格一像素`;
  const read = readArtworkImage(decoded);
  if ("problems" in read) return read.problems.join("；");
  if (gridStats(read.grid).beads === 0) return "图片没有一颗珠子（整张透明）";
  const problems = failedChecks(admissionChecks(read.grid, resolveArtSize(preset.key, composition)));
  if (problems.length > 0) return problems.join("；");
  try {
    return { size: preset.key, grid: read.grid, trace: readBeadOutput(bytes, preset) };
  } catch (error) {
    return error instanceof Error ? error.message : "来源记录无法读取";
  }
}

const usage = choice({ candidate: "待审核画作", reference: "竞品参考（仅供对照）" }).default("candidate").meta({
  title: "导入用途",
  description: "竞品参考仅用于校准和对照，导入后不能采用或出关。",
});
const source = z
  .string()
  .trim()
  .min(1)
  .max(30000)
  .meta({ title: "来源与授权", description: "图从哪来、能怎么用（写进报告）" });
const picture = {
  image: z
    .string()
    .min(1)
    .max(BASE64_MAX)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/)
    .meta({
      title: "成品 PNG",
      description: "一格一像素的游戏色卡 PNG，自动识别尺寸。可带外部工具的来源记录。",
      contentEncoding: "base64",
      contentMediaType: "image/png",
    }),
  title: z.string().trim().min(1).max(ART_TITLE_MAX).meta({ title: "名称", description: "画作名，不用写尺寸" }),
  composition: choice(IMPORT_COMPOSITION)
    .default("PRESET")
    .meta({ title: "构图", description: "默认 17×18 允许留空，其余须铺满。留空的大画幅选主体。" }),
};

const Params = z
  .strictObject({
    ...picture,
    usage,
    source,
    size: choice(Object.fromEntries(ART_SIZES.map((s) => [s.key, s.title])))
      .optional()
      .meta({ title: "画作尺寸", description: "由图片识别", readOnly: true }),
  })
  .check((ctx) => {
    const p = ctx.value;
    const read = readFinished(p.image, p.composition);
    const message =
      typeof read === "string"
        ? read
        : p.size !== undefined && p.size !== read.size
          ? "指定尺寸与图片不一致"
          : undefined;
    if (message !== undefined) ctx.issues.push({ code: "custom", input: p.image, path: ["image"], message });
    else if (typeof read !== "string") ctx.value = { ...p, size: read.size };
  });
type P = z.output<typeof Params>;

export const artImport = defineJob({
  type: `${JOB_NAMESPACE}.${IMPORT.key}`,
  title: IMPORT.title,
  description: "导入外部画好的成品 PNG，一格一像素。只核对尺寸、色卡和透明规则，不改动任何一格。",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "artwork",
  max_items: 1,
  errors: ["PIXEL_BUS_ARTWORK_NOT_ADMITTED"],
  params: Params,
  timeout_ms: 60_000,
  execute: async (ctx: GameContext<P>, p: P) => {
    const read = readFinished(p.image, p.composition);
    if (typeof read === "string") return ctx.fail("PIXEL_BUS_ARTWORK_NOT_ADMITTED", read);
    const reference = p.usage === "reference";
    return finishSingle(
      ctx,
      IMPORT,
      { size: read.size, composition: p.composition },
      ctx.seed(),
      {
        title: p.title,
        grid: read.grid,
        exact: true,
        fidelity: null,
        detail: "逐格保留，未改尺寸或颜色",
        ...(reference ? { reference_only: true as const } : {}),
      },
      {
        before: [
          step("导入", `${reference ? "竞品参考，仅供对照" : "待审核画作"}；逐格保留，未改尺寸或颜色`, [
            { kind: "LIST", title: "来源与授权", entries: p.source.split("\n") },
          ]),
          ...(read.trace === null ? [] : [traceStep(read.trace)]),
        ],
      },
    );
  },
});

const Entry = z.strictObject(picture).check((ctx) => {
  const read = readFinished(ctx.value.image, ctx.value.composition);
  if (typeof read === "string")
    ctx.issues.push({ code: "custom", input: ctx.value.image, path: ["image"], message: read });
});

export const artImportBatch = defineJob({
  type: `${JOB_NAMESPACE}.${IMPORT.key}_batch`,
  title: `${IMPORT.title}（批量）`,
  description: `一次导入至多 ${IMPORT_BATCH_MAX} 张成品，可混合尺寸。有一张不合格就整批不受理，并指出是哪张。每张单独审核。`,
  kind: "BATCH",
  entry_type: artImport.type,
  select: "ALL",
  params: z.strictObject({
    entries: z
      .array(Entry)
      .min(1)
      .max(IMPORT_BATCH_MAX)
      .meta({ title: "成品", description: `1–${IMPORT_BATCH_MAX} 张` }),
    usage,
    source,
  }),
  plan: ({ entries, ...shared }) => entries.map((entry) => ({ ...entry, ...shared })),
});
