// 只组装请求体。游戏、活跃模型、执行环境等动态条件由 submitJob 受理时再次检查。
import { defineTool, RenderRecipeContent, z } from "@erp4/sdk";
import { FRAME_SIDE_MAX } from "../skin/content.ts";

const limit = 200;
const view = z.strictObject({ name: z.string().trim().min(1).max(120), recipe: RenderRecipeContent });
const job = z.strictObject({
  type: z.literal("production.render_model"),
  params: view.extend({ model: z.uuid() }),
});
export const modelRenderPlanTool = defineTool({
  name: "model_render_plan",
  title: "生成模型渲染计划",
  description:
    "按模型 ID 和命名视角的输入顺序生成至多 200 份 submitJob 请求体。纯计算，不检查库存、不提交任务。正式单边最多 2048 像素，预览最多 4096。",
  input: z
    .strictObject({
      models: z.array(z.uuid()).min(1).max(limit),
      views: z.array(view).min(1).max(limit),
    })
    .superRefine(({ models, views }, ctx) => {
      if (models.length * views.length > limit) ctx.addIssue({ code: "custom", message: "计划超过 200 张" });
      if (new Set(models.map((id) => id.toLowerCase())).size !== models.length)
        ctx.addIssue({ code: "custom", path: ["models"], message: "模型重复" });
      if (new Set(views.map((v) => v.name)).size !== views.length)
        ctx.addIssue({ code: "custom", path: ["views"], message: "视角名称重复" });
      views.forEach(({ recipe: r }, i) => {
        if (r.purpose === "RENDER" && Math.max(r.pixel_width, r.pixel_height) > FRAME_SIDE_MAX)
          ctx.addIssue({
            code: "custom",
            path: ["views", i, "recipe"],
            message: `正式图单边不能超过 ${FRAME_SIDE_MAX} 像素`,
          });
      });
    }),
  output: z.strictObject({ jobs: z.array(job).min(1).max(limit) }),
  run: ({ models, views }) => ({
    jobs: models.flatMap((id) =>
      views.map((v) => ({ type: "production.render_model" as const, params: { model: id.toLowerCase(), ...v } })),
    ),
  }),
  examples: [
    {
      models: ["0193a000-0000-7000-8000-00000000000a"],
      views: [
        {
          name: "斜侧面",
          recipe: {
            version: 1,
            purpose: "PREVIEW",
            projection: "ORTHOGRAPHIC",
            yaw_deg: -42,
            pitch_deg: 22,
            pixel_width: 640,
            pixel_height: 420,
            light: "STUDIO",
            transparent: true,
          },
        },
      ],
    },
  ],
});
