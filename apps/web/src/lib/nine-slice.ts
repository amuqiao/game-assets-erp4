// 界面图的九宫格边距（ADR-0042 §12）：产品声明了 `media.nine_slice`（四个边距各从件的哪个属性读）时，按声明读出四个
// 非负整数；前端不认具体产品。声明了但这件的值缺失或不是非负整数时返回问题说明，由页面显示，不当作没有声明。
import type { components } from "@erp4/api-types";

type Product = components["schemas"]["Product"];
type AttributeValue = components["schemas"]["AttributeValue"];

export interface NineSliceMargins {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export type NineSliceRead =
  | { readonly kind: "none" }
  | { readonly kind: "invalid"; readonly attribute: string }
  | { readonly kind: "margins"; readonly margins: NineSliceMargins };

const SIDES = ["top", "right", "bottom", "left"] as const;

export function nineSliceOf(
  product: Product | undefined,
  attributes: Readonly<Record<string, AttributeValue>>,
): NineSliceRead {
  const declared = product?.media.nine_slice ?? null;
  if (declared === null) return { kind: "none" };
  const values: Partial<Record<(typeof SIDES)[number], number>> = {};
  for (const side of SIDES) {
    const value = attributes[declared[side]];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0)
      return { kind: "invalid", attribute: declared[side] };
    values[side] = value;
  }
  return { kind: "margins", margins: values as NineSliceMargins };
}
