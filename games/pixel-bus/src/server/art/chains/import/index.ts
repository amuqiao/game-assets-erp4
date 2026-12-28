// 成品原格导入（B2-0020）：外部工具画好的成品 PNG，一格一像素。只核对，不改尺寸、不合色、不补格。

import { choice, defineJob, type GameContext, z } from "@erp4/sdk";
import { decodePng, PngArchiveError, PngError } from "@erp4/sdk/png";
import { admissionChecks, failedChecks, gridStats } from "../../../../shared/artwork/admission.ts";
import type { Grid } from "../../../../shared/artwork/image.ts";
import { readArtworkImage } from "../../../../shared/artwork/pixels.ts";
import {
  ART_SIZES,
  IMPORT_COMPOSITION,
  type ImportComposition,
  resolveArtSize,
} from "../../../../shared/artwork/sizes.ts";
import { JOB_NAMESPACE } from "../../../../shared/game.ts";
import { SIZE_PRESETS, type SizeKey, sizeOf } from "../../../../shared/sizes.ts";
import { ART_TITLE_MAX } from "../../../job-schemas.ts";
import { USAGES } from "../../../usage.ts";
import { BASE64_MAX, IMPORT_BATCH_MAX, IMPORT_PNG_MAX, unpackPictures } from "../../archive.ts";
import { step } from "../../report-parts.ts";
import { type ChainInfo, finishSingle } from "../kit.ts";
import { type BeadOutput, readBeadOutput, traceStep } from "./trace.ts";

export const IMPORT: ChainInfo = {
  key: "art_import",
  title: "导入关卡画作",
  version: 10,
  source_kind: "imported",
};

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

const usage = choice(USAGES).default("production").meta({
  title: "用途",
  description: "准备进游戏选正式制作，试做选实验，竞品的画选竞品对照。后两种出的关卡不能发布。之后不能改",
});
const SOURCE_MAX = 30_000;
const source = z
  .string()
  .trim()
  .min(1)
  .max(SOURCE_MAX)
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
        usage: p.usage,
      },
      {
        before: [
          step("导入", `用途：${USAGES[p.usage]}；逐格保留，未改尺寸或颜色`, [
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

// ZIP 只负责传输。使用原批量 Job 冻结每张 PNG，子任务不持有整包。
function unpack(archive: string, source: string) {
  return unpackPictures(archive).map(({ name, title, image }) => {
    const origin = `${source}\nZIP 文件名：${name}`;
    if (origin.length > SOURCE_MAX)
      throw new PngArchiveError(`${name}：来源加文件名超过 ${SOURCE_MAX} 字符，请缩短来源说明`);
    return {
      name,
      source: origin,
      image,
      title,
      composition: "PRESET" as const,
    };
  });
}

const BatchParams = z
  .strictObject({
    archive: z.string().min(1).max(BASE64_MAX).optional().meta({
      title: "画作 ZIP",
      description:
        "直接选择 bead-pixgen 导出的 ZIP，根目录只放 PNG。整包及解包后均不超过 512 KiB，文件名作为画作名，按尺寸默认构图。",
      contentEncoding: "base64",
      contentMediaType: "application/zip",
    }),
    entries: z.array(Entry).max(IMPORT_BATCH_MAX).optional().meta({
      title: "逐张添加 PNG",
      description: "与 ZIP 二选一。需要单独指定名称或构图时使用。",
    }),
    usage,
    source,
  })
  .check((ctx) => {
    const { archive, entries } = ctx.value;
    const reject = (message: string) => ctx.issues.push({ code: "custom", input: archive, path: ["archive"], message });
    if ((archive !== undefined) === Boolean(entries?.length)) {
      reject("请上传一个画作 ZIP 或逐张添加 PNG，两种方式只能选一种");
      return;
    }
    if (archive === undefined || archive.length > BASE64_MAX) return;
    try {
      for (const entry of unpack(archive, ctx.value.source)) {
        const result = readFinished(entry.image, entry.composition);
        if (typeof result === "string") reject(`${entry.name}：${result}`);
      }
    } catch (error) {
      if (!(error instanceof PngArchiveError)) throw error;
      reject(error.message);
    }
  });

export const artImportBatch = defineJob({
  type: `${JOB_NAMESPACE}.${IMPORT.key}_batch`,
  title: `${IMPORT.title}（批量）`,
  description: `选择画作 ZIP 或逐张添加 PNG，至多 ${IMPORT_BATCH_MAX} 张，可混合尺寸。一张不合格就整批不受理。入库后逐张审核。`,
  kind: "BATCH",
  entry_type: artImport.type,
  select: "ALL",
  params: BatchParams,
  plan: ({ archive, entries, usage, source }) => {
    if (archive !== undefined) return unpack(archive, source).map(({ name: _name, ...entry }) => ({ ...entry, usage }));
    if (!entries?.length) throw new Error("Missing PNG entries");
    return entries.map((entry) => ({ ...entry, usage, source }));
  },
});
