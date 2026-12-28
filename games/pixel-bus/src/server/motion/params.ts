// 生产与 Agent 计划共用同一组字段。画法参数由 shared 的范围约束维护。
import { choice, itemRef, z } from "@erp4/sdk";
import { draftMotion, tuningLimits } from "../../shared/motion/config.ts";
import { inheritedProductionUsageParam } from "../content-usage.ts";
import { draftDelivery, previewFields, templateChoices } from "./eligibility.ts";

const percent = (key: keyof typeof tuningLimits, title: string, description: string) =>
  z.int().min(tuningLimits[key].min).max(tuningLimits[key].max).multipleOf(5).default(100).meta({
    title,
    description,
    "x-parameter-role": "PERCENT",
  });

export const MotionParams = z.strictObject({
  production_usage: inheritedProductionUsageParam,
  title: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .meta({ title: "动效名称", examples: ["小猫扑像素 · 暖黄"] }),
  template: choice(templateChoices)
    .default("cat_pixel")
    .meta({
      title: "动效模板",
      description: "三个百分比均为 100% 时使用原稿，修改任一项即使用调参版。颜色不影响交付资格。",
      "x-draft-preview": {
        player: "motion_view",
        delivery: draftDelivery,
        fields: previewFields,
      },
    }),
  ink: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default("#ffffff")
    .meta({
      title: "线条颜色",
      description: "六位十六进制颜色。预览背景为深色，浅色线条更容易辨认。",
      examples: ["#FFD36A"],
    }),
  stroke: percent("stroke", "线条粗细（%）", "100% 保持原稿线宽。"),
  speed: percent("speed", "播放速度（%）", "100% 保持原稿节奏，淡出时长由播放器管理。"),
  amplitude: percent("amplitude", "运动幅度（%）", "100% 保持原稿动作，画布中的整体缩放独立控制。"),
  derived_from_motion: itemRef("procedural_motion").optional().meta({
    title: "来源动效",
    description: "确实基于已有件调整时选填。新件独立保存全部参数，不读取来源继续播放。",
  }),
});

export function motionFromParams({ template, ink, stroke, speed, amplitude }: z.output<typeof MotionParams>) {
  return draftMotion({ template, ink, stroke, speed, amplitude });
}
