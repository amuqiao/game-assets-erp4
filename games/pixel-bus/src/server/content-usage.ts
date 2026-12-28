// 内容用途与分类、交付位置分别维护。派生作品保留输入的用途边界。
import { type AttributeDeclaration, choice, GameFailure, type InputItem } from "@erp4/sdk";
import { USAGES, type Usage } from "./usage.ts";

export const productionUsageAttribute: AttributeDeclaration = {
  name: "production_usage",
  title: "使用用途",
  type: "ENUM",
  enum_values: Object.entries(USAGES).map(([value, title]) => ({ value, title })),
  required: true,
  source: "GIVEN",
  key: true,
  description: "正式制作可交付游戏；实验和竞品对照仅用于各自用途。分类与目标槽另行填写。",
};

/** 成品库允许未定用途的原件入库，派生和交付均需明确用途。生产任务始终写明。 */
export const stockUsageAttribute: AttributeDeclaration = {
  ...productionUsageAttribute,
  required: false,
  description: "未指定用途的原件仅可查阅，不能用于派生或交付。正式制作可交付，实验和竞品仅限各自用途。",
};

export const productionUsageParam = choice(USAGES).default("production").meta({
  title: "使用用途",
  description: "决定作品能否正式交付。派生作品不可把实验或竞品对照来源改为正式制作。",
});
export const inheritedProductionUsageParam = choice(USAGES).optional().meta({
  title: "使用用途",
  description: "留空继承来源用途；实验与竞品对照来源只允许生成同用途作品。",
});

const artworkProducts = new Set(["source_artwork", "artwork", "level"]);
const contentProducts = new Set([
  "skin_image",
  "ui_image",
  "audio",
  "reference_image",
  "style",
  "asset_sheet",
  "procedural_motion",
  "vehicle_skin",
  "passenger_skin",
]);

/** 创意卡和三维模型没有内容用途；实际投入的图像、声音及其组合都必须已标明用途。 */
export function contentUsage(
  requested: Usage | undefined,
  inputs: readonly Pick<InputItem, "item_id" | "product" | "attributes">[] = [],
): Usage {
  const restrictions = new Set<Usage>();
  for (const item of inputs) {
    const key = artworkProducts.has(item.product)
      ? "usage"
      : contentProducts.has(item.product)
        ? "production_usage"
        : null;
    if (key === null) continue;
    const value = item.attributes[key];
    if (typeof value !== "string" || !Object.hasOwn(USAGES, value))
      throw new GameFailure("PIXEL_BUS_USAGE_NOT_ALLOWED", `来源 ${item.item_id} 未明确使用用途，请先完成用途登记`);
    if (value !== "production") restrictions.add(value as Usage);
  }
  if (restrictions.size > 1) throw new GameFailure("PIXEL_BUS_USAGE_NOT_ALLOWED", "实验与竞品对照素材不可混合生成作品");
  const inherited = [...restrictions][0] ?? "production";
  const usage = requested ?? inherited;
  if (restrictions.size > 0 && usage !== inherited)
    throw new GameFailure(
      "PIXEL_BUS_USAGE_NOT_ALLOWED",
      `来源仅可用于${USAGES[inherited]}，不能生成${USAGES[usage]}作品`,
    );
  return usage;
}

export const formalContentConditions = [{ attribute: "production_usage", op: "EQ", value: "production" }] as const;
export const formalContentProblems = (attributes: Readonly<Record<string, unknown>>) =>
  attributes.production_usage === "production" ? [] : ["只允许交付已明确标记为正式制作的素材"];
