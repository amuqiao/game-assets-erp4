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

/** 默认是否循环：件带 BOOLEAN 属性 `loopable` 且为真（音乐做过循环交叉淡化）；没有这个属性就默认关。 */
export const defaultLoop = (attributes: Readonly<Record<string, AttributeValue>>): boolean =>
  attributes.loopable === true;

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
        loop: defaultLoop(item.attributes),
      }
    : undefined;
}
