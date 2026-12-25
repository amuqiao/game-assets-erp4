// The step side of a production (ADR-0014 §4, ADR-0018 §1, ADR-0025 §1): check the game's output against the product
// (count, media types, size, content validation) before anything is written, register every file in the ledger in its own
// small transaction and commit, then write the objects. The step returns only references; a rerun step registers and
// writes the same or other files again, all of them in the ledger, so nothing is orphaned.
import type { BlobRef } from "@erp4/platform";
import { AppError, sha256Hex } from "@erp4/platform";
import {
  type ProducedFile,
  type ProductDeclaration,
  type ProductionOutput,
  REPORT_MEDIA_TYPE,
  ReportDocumentSchema,
  reportAudioEvidenceIds,
  reportEvidenceIds,
  reportProblems,
} from "@erp4/sdk";
import type { ProductionDeps } from "./ports.ts";

/** One produced item as the success transaction receives it: attributes and file references. */
export interface StoredItem {
  readonly reference_only?: true;
  readonly attributes: Readonly<Record<string, unknown>>;
  readonly content: BlobRef;
  readonly report: BlobRef | null;
  /** Evidence the report references (its IMAGES blocks); the success transaction pins it (ADR-0018 §4). */
  readonly evidence: readonly string[];
  /** Audio evidence the report references (its AUDIO blocks), pinned through the audio service. */
  readonly audio_evidence: readonly string[];
}

export interface StoredOutput {
  readonly items: readonly StoredItem[];
}

/** The product's `MEASURED` attribute names when the server reads them (`measure_content`), else none. */
function measuredNames(product: ProductDeclaration): string[] {
  if (product.measure_content === undefined) return [];
  return product.attributes.filter((a) => a.source === "MEASURED").map((a) => a.name);
}

function problemsOf(
  product: ProductDeclaration,
  output: ProductionOutput,
  maxItems: number,
  maxBytes: number,
): string[] {
  const problems: string[] = [];
  const measured = measuredNames(product);
  if (output.items.length < 1 || output.items.length > maxItems)
    problems.push(`产出 ${output.items.length} 件，须为 1–${maxItems} 件`);
  output.items.forEach((item, index) => {
    if (item.reference_only && !product.review_required)
      problems.push(`第 ${index + 1} 件：只有启用人工审核的产品才能标为仅供参考`);
    if (item.content.bytes.byteLength > maxBytes)
      problems.push(`第 ${index + 1} 件原件 ${item.content.bytes.byteLength} 字节，超过产品上限 ${maxBytes} 字节`);
    const given = measured.filter((name) => Object.hasOwn(item.attributes, name));
    if (given.length > 0) problems.push(`第 ${index + 1} 件：${given.join("、")} 由平台从原件量出，游戏不能给`);
    if (!product.media.content.includes(item.content.media_type))
      problems.push(`第 ${index + 1} 件原件的媒体类型 ${item.content.media_type} 不在产品允许的列表中`);
    if (item.report !== undefined && !(product.media.report ?? []).includes(item.report.media_type))
      problems.push(`第 ${index + 1} 件报告的媒体类型 ${item.report.media_type} 不在产品允许的列表中`);
    if (item.report?.media_type === REPORT_MEDIA_TYPE)
      for (const problem of reportProblems(item.report.bytes)) problems.push(`第 ${index + 1} 件报告：${problem}`);
    for (const problem of product.validate_content?.(item.content.bytes, item.attributes) ?? [])
      problems.push(`第 ${index + 1} 件：${problem}`);
  });
  return problems;
}

/** What `measure_content` reads; reading a non-MEASURED attribute is a bug of the game. */
function readings(product: ProductDeclaration, bytes: Uint8Array): Readonly<Record<string, unknown>> {
  const read = product.measure_content?.(bytes) ?? {};
  const names = measuredNames(product);
  const stray = Object.keys(read).filter((name) => !names.includes(name));
  if (stray.length > 0)
    throw new Error(`measure_content of ${product.id} read non-MEASURED attributes: ${stray.join(", ")}`);
  return read;
}

/**
 * `maxBytes` is the product's content limit (`ItemsService.contentMaxBytes`, the same one import checks). A product
 * with `measure_content` gets its `MEASURED` attributes read here, as import reads them (ADR-0042 §1).
 */
export async function storeOutput(
  deps: ProductionDeps,
  product: ProductDeclaration,
  maxItems: number,
  maxBytes: number,
  output: ProductionOutput,
): Promise<StoredOutput> {
  const problems = problemsOf(product, output, maxItems, maxBytes);
  if (problems.length > 0) throw new AppError("PRODUCTION_OUTPUT_INVALID", { detail: problems.join("；") });
  const files: ProducedFile[] = output.items.flatMap((item) =>
    item.report === undefined ? [item.content] : [item.content, item.report],
  );
  await deps.database.transaction(async (tx) => {
    for (const file of files)
      await deps.items.registerBlob(tx, { sha256: sha256Hex(file.bytes), size_bytes: file.bytes.byteLength });
  });
  const put = (file: ProducedFile) => deps.items.putBlob(file.bytes, file.media_type);
  const items: StoredItem[] = [];
  for (const item of output.items)
    items.push({
      ...(item.reference_only ? { reference_only: true as const } : {}),
      attributes: { ...item.attributes, ...readings(product, item.content.bytes) },
      content: await put(item.content),
      report: item.report === undefined ? null : await put(item.report),
      evidence: reported(item.report, reportEvidenceIds),
      audio_evidence: reported(item.report, reportAudioEvidenceIds),
    });
  return { items };
}

/** The evidence ids `pick` reads from a `ReportDocument` report (none for any other attachment). */
function reported(
  report: ProducedFile | undefined,
  pick: (document: ReturnType<typeof ReportDocumentSchema.parse>) => string[],
): string[] {
  return report?.media_type === REPORT_MEDIA_TYPE
    ? pick(ReportDocumentSchema.parse(JSON.parse(new TextDecoder().decode(report.bytes))))
    : [];
}
