// 产出件的属性检查（ADR-0027 §7）：items 入库用的同一份纯函数（`checkAttributes`），这里只把产品声明转成它要的形状。

import type { AttributeValues } from "../attributes.ts";
import { type AttributeIssue, checkAttributes } from "../check-attributes.ts";
import type { ProductDeclaration } from "../products.ts";

/** 按产品声明检查属性值，返回问题；空表示合格。 */
export function attributeIssuesOf(product: ProductDeclaration, values: AttributeValues): readonly AttributeIssue[] {
  return checkAttributes(
    {
      attributes: product.attributes.map((a) => ({
        name: a.name,
        type: a.type,
        item_type: a.item_type ?? null,
        constraints: a.constraints ?? {},
        enum_values: a.enum_values?.map((e) => e.value) ?? null,
        required: a.required,
      })),
    },
    values,
  ).issues;
}
