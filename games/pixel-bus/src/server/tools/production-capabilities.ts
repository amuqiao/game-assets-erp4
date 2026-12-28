import { defineTool, z } from "@erp4/sdk";
import { ART_CRAFT_SIZES, artSizeByKey } from "../../shared/artwork/sizes.ts";
import { DEFAULT_SIZE, PRODUCT_GRID_LIMITS, SIZE_PRESETS } from "../../shared/sizes.ts";

export const productionCapabilitiesTool = defineTool({
  name: "production_capabilities",
  title: "关卡生产能力",
  description: "列出当前精确登记的画幅、颜色边界、出关默认参数与每种画作工艺的支持情况。界面和 CLI 使用相同结果。",
  input: z.strictObject({}),
  output: z.strictObject({
    width_max: z.int(),
    height_max: z.int(),
    sizes: z.array(
      z.strictObject({
        key: z.string(),
        width: z.int(),
        height: z.int(),
        colors_min: z.int(),
        colors_max: z.int(),
        columns: z.int(),
        seat_cap: z.int(),
        default: z.boolean(),
        default_composition: z.enum(["SUBJECT", "SCENE"]),
        crafts: z.array(
          z.strictObject({
            key: z.string(),
            supported: z.boolean(),
            composition_selectable: z.boolean(),
            reason: z.string(),
          }),
        ),
      }),
    ),
  }),
  run: () => ({
    width_max: PRODUCT_GRID_LIMITS.width,
    height_max: PRODUCT_GRID_LIMITS.height,
    sizes: SIZE_PRESETS.map((size) => ({
      key: size.key,
      width: size.width,
      height: size.height,
      colors_min: size.colors.min,
      colors_max: size.colors.max,
      columns: size.columns,
      seat_cap: size.seatCap,
      default: size.key === DEFAULT_SIZE,
      default_composition: artSizeByKey(size.key).composition,
      crafts: Object.entries(ART_CRAFT_SIZES).map(([key, sizes]) => {
        const supported = (sizes as readonly string[]).includes(size.key);
        return {
          key,
          supported,
          composition_selectable: supported && (key === "art_import" || key === "art_process"),
          reason: supported ? "已支持此规格" : "该工艺尚未验证此规格",
        };
      }),
    })),
  }),
  examples: [{}],
});
