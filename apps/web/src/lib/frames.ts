// 横条原件的帧（ADR-0042 §12）：产品声明了 `media.frames` 时，帧数与各帧状态名从件的哪两个属性读。前端不认具体产品，
// 只按声明读；属性缺失或形状不对（不是正整数、状态名个数对不上）时不按横条显示。
import type { components } from "@erp4/api-types";

type Product = components["schemas"]["Product"];
type AttributeValue = components["schemas"]["AttributeValue"];

export interface StripFrames {
  readonly frames: number;
  /** 各帧的状态名；没有声明或这件没给时为 null（按序号标）。 */
  readonly labels: readonly string[] | null;
}

export function stripFramesOf(
  product: Product | undefined,
  attributes: Readonly<Record<string, AttributeValue>>,
): StripFrames | null {
  const declared = product?.media.frames ?? null;
  if (declared === null) return null;
  const frames = attributes[declared.count];
  if (typeof frames !== "number" || !Number.isInteger(frames) || frames < 1) return null;
  const labels = declared.labels === null ? undefined : attributes[declared.labels];
  const named =
    Array.isArray(labels) && labels.length === frames && labels.every((l) => typeof l === "string")
      ? (labels as string[])
      : null;
  return { frames, labels: named };
}
