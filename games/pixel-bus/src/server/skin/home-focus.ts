// 保存取景只派生同一张 PNG 的参数件。锚点由现有 asset-pack 图片块交付。

import { defineJob, formatAnchor, itemRef, z } from "@erp4/sdk";
import { JOB_NAMESPACE } from "../../shared/game.ts";
import { contentUsage, inheritedProductionUsageParam } from "../content-usage.ts";
import { HOME_CORNERS as anchorNames, FRAME_SIDE_MAX } from "./content.ts";

import { HOME_COMPOSITION, HOME_FOCUS_SAMPLES, HOME_FOCUS_VIEWS } from "./home-composition.ts";

const match = { target_slot: "home.illustration", frames: 1, alpha: false } as const;
// 来自 Pixel Bus 的可见舞台样本。top/bottom 是扣除安全区和出发键以后的主体边界。
const preview = {
  source: "derived_from_skin",
  match,
  anchors: anchorNames,
  ...HOME_COMPOSITION,
  generateType: `${JOB_NAMESPACE}.home_image_generate`,
  samples: HOME_FOCUS_SAMPLES,
  views: HOME_FOCUS_VIEWS,
};
const edge = z.int().min(0).max(FRAME_SIDE_MAX);
const params = z
  .strictObject({
    production_usage: inheritedProductionUsageParam,
    derived_from_skin: z
      .array(itemRef("skin_image"))
      .length(1)
      .meta({ title: "首页插画", description: "请在素材详情的取景预览中框选，或按原图像素填入四条边。" }),
    left: edge.meta({ title: "左边（像素）", "x-image-focus": preview }),
    top: edge.meta({ title: "上边（像素）" }),
    right: edge.meta({ title: "右边（像素）" }),
    bottom: edge.meta({ title: "下边（像素）" }),
  })
  .refine((p) => p.left < p.right && p.top < p.bottom, {
    message: "主体框的右下角必须在左上角的右下方",
    path: ["right"],
  });

const invalid = "PIXEL_BUS_HOME_FOCUS_INVALID";
export const homeImageFocus = defineJob({
  type: `${JOB_NAMESPACE}.home_image_focus`,
  title: "首页插画取景",
  description: "保留原图，按主体框另存一件可交付的首页插画。建议从素材详情打开取景预览。",
  kind: "PRODUCTION",
  product: "skin_image",
  execution: "LEAF",
  max_items: 1,
  paid: false,
  inputs: ["derived_from_skin"],
  errors: ["PIXEL_BUS_USAGE_NOT_ALLOWED", invalid],
  params,
  async execute(ctx, p) {
    const item = await ctx.readInput("derived_from_skin", 0);
    const a = item.attributes;
    const { width, height, target_slot, theme } = a;
    if (
      item.media_type !== "image/png" ||
      a.target_slot !== match.target_slot ||
      a.frames !== 1 ||
      a.alpha !== false ||
      a.layers !== undefined ||
      typeof target_slot !== "string" ||
      typeof width !== "number" ||
      typeof height !== "number" ||
      width !== a.frame_width ||
      width > FRAME_SIDE_MAX ||
      height > FRAME_SIDE_MAX ||
      (a.anchor_names !== undefined &&
        (!Array.isArray(a.anchor_names) ||
          a.anchor_names.length !== 2 ||
          a.anchor_names[0] !== anchorNames[0] ||
          a.anchor_names[1] !== anchorNames[1])) ||
      (a.anchors !== undefined && a.anchor_names === undefined)
    )
      return ctx.fail(invalid, "请选择单帧、不透明、无分层且未绑定其他锚点的首页插画");
    if (p.right > width || p.bottom > height) return ctx.fail(invalid, "主体框超出首页插画原图");
    const anchors = [
      formatAnchor({ name: anchorNames[0], x: p.left / width, y: p.top / height }),
      formatAnchor({ name: anchorNames[1], x: p.right / width, y: p.bottom / height }),
    ];
    return {
      items: [
        {
          attributes: {
            target_slot,
            production_usage: contentUsage(p.production_usage, [item]),
            ...(typeof a.usage === "string" ? { usage: a.usage } : {}),
            ...(typeof theme === "string" ? { theme } : {}),
            frames: 1,
            frame_width: width,
            anchors,
            anchor_names: [...anchorNames],
          },
          content: { bytes: item.content, media_type: "image/png" },
        },
      ],
    };
  },
});
