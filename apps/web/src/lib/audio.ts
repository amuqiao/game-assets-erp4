// 音频件的通用判断（ADR-0042 §12）：只认媒体类型、产品声明的 `media.waveform` 与件的属性，不认具体产品。
import type { components } from "@erp4/api-types";
import { itemContentUrl } from "./urls.ts";

type Product = components["schemas"]["Product"];
type AttributeValue = components["schemas"]["AttributeValue"];

export const isAudio = (mediaType: string): boolean => mediaType.startsWith("audio/");

/** 产品声明的波形属性（`media.waveform`）在这件上的峰值（0–1）；没声明或没量出则 null。 */
export function waveformOf(
  product: Product | undefined,
  attributes: Readonly<Record<string, AttributeValue>>,
): readonly number[] | null {
  const name = product?.media.waveform ?? null;
  const value = name === null ? undefined : attributes[name];
  return Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === "number")
    ? (value as number[])
    : null;
}

/** 默认是否循环：产品声明的 `media.loop` 指向的 BOOLEAN 属性在这件上为真；没声明就默认关。 */
export function defaultLoop(
  product: Product | undefined,
  attributes: Readonly<Record<string, AttributeValue>>,
): boolean {
  const name = product?.media.loop ?? null;
  return name !== null && attributes[name] === true;
}

type ReportDocument = components["schemas"]["ReportDocument"];
type ReportBlock = ReportDocument["blocks"][number];
export type HeatmapBlock = Extract<ReportBlock, { kind: "HEATMAP" }>;

/** 报告里（含收起的节）第一块标为 `SPECTROGRAM` 视图的热力图；没有就 null。前端只认 `view`，不认游戏的块名。 */
export function spectrogramOf(document: ReportDocument): HeatmapBlock | null {
  const walk = (blocks: readonly ReportBlock[]): HeatmapBlock | null => {
    for (const block of blocks) {
      if (block.kind === "HEATMAP" && block.view === "SPECTROGRAM") return block;
      if (block.kind === "SECTION") {
        const found = walk(block.blocks);
        if (found !== null) return found;
      }
    }
    return null;
  };
  return walk(document.blocks);
}

/** 产品声明的描述属性（`description_attribute`）在这件上的文字；没声明或没填则 null。 */
export function descriptionOf(
  product: Product | undefined,
  attributes: Readonly<Record<string, AttributeValue>>,
): string | null {
  const name = product?.description_attribute ?? null;
  const value = name === null ? undefined : attributes[name];
  return typeof value === "string" && value !== "" ? value : null;
}

/** 一件音频在列表里的显示：它的声音地址与波形（没有则 null）。 */
export interface AudioCover {
  readonly src: string;
  readonly peaks: readonly number[] | null;
  readonly loop: boolean;
}

/** 列表行、卡片、对比与选件弹窗里的音频件：不是音频就 undefined（照常显示缩略图）。 */
export function audioCoverOf(
  gameId: string,
  item: {
    readonly id: string;
    readonly media_type: string;
    readonly attributes: Readonly<Record<string, AttributeValue>>;
  },
  product: Product | undefined,
): AudioCover | undefined {
  return isAudio(item.media_type)
    ? {
        src: itemContentUrl(gameId, item.id),
        peaks: waveformOf(product, item.attributes),
        loop: defaultLoop(product, item.attributes),
      }
    : undefined;
}
