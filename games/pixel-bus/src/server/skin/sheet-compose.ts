// 整张原图先落件，切分只消费该原件。编排与生图分队列，失败可从原图免费重切。
import { defineJob, z } from "@erp4/sdk";
import { JOB_NAMESPACE } from "../../shared/game.ts";
import {
  AssetSheetGenerateParams,
  AssetSheetSliceParams,
  AssetSheetSliceUiParams,
  assetSheetGenerate,
  assetSheetSlice,
  assetSheetSliceUi,
} from "./sheet.ts";

const { sliced_from: _skinSource, ...skinFields } = AssetSheetSliceParams.shape;
const { sliced_from: _uiSource, ...uiFields } = AssetSheetSliceUiParams.shape;
const params = z
  .strictObject({
    image: AssetSheetGenerateParams.meta({ title: "组图设计" }),
    skin: z.strictObject(skinFields).optional().meta({ title: "游戏美术图切分" }),
    ui: z.strictObject(uiFields).optional().meta({ title: "界面图切分" }),
  })
  .superRefine((p, ctx) => {
    const skin = new Set(p.image.cells.filter((c) => c.target_product === "skin_image").map((c) => c.target_slot));
    const ui = new Set(p.image.cells.filter((c) => c.target_product === "ui_image").map((c) => c.target_slot));
    if (!skin.size && p.skin)
      ctx.addIssue({ code: "custom", path: ["skin"], message: "组图没有游戏美术图，请移除该切分配置" });
    if (!ui.size && p.ui) ctx.addIssue({ code: "custom", path: ["ui"], message: "组图没有界面图，请移除该切分配置" });
    if (ui.size && !p.ui) ctx.addIssue({ code: "custom", path: ["ui"], message: "请为界面图填写交付尺寸和九宫格边距" });
    for (const [key, schema, value] of [
      ["skin", AssetSheetSliceParams, p.skin],
      ["ui", AssetSheetSliceUiParams, p.ui],
    ] as const) {
      if (value === undefined) continue;
      const checked = schema.safeParse({ ...value, sliced_from: "sheet-pending" });
      if (!checked.success)
        for (const issue of checked.error.issues) ctx.addIssue({ ...issue, path: [key, ...issue.path] });
    }
    for (const target of [...(p.skin?.item_frames ?? []), ...(p.skin?.item_classifications ?? [])]) {
      if (!skin.has(target.target_slot))
        ctx.addIssue({ code: "custom", path: ["skin"], message: `没有游戏美术图槽 ${target.target_slot}` });
    }
    if (p.ui) {
      const selected = new Set(p.ui.targets.map((t) => t.target_slot));
      if ([...ui].some((s) => !selected.has(s)) || [...selected].some((s) => !ui.has(s)))
        ctx.addIssue({ code: "custom", path: ["ui", "targets"], message: "界面图交付规格须恰好覆盖全部界面图格" });
    }
    if (!p.image.alpha && ((skin.size && p.skin?.mode !== "grid") || (ui.size && p.ui?.mode !== "grid")))
      ctx.addIssue({ code: "custom", path: ["image", "alpha"], message: "不透明组图的切分方式必须全部选择按格切分" });
  });

const item = z.looseObject({ item_id: z.string() });
const made = z.looseObject({ items: z.array(item).min(1) });
const result = z.strictObject({
  sheet: z.strictObject({ job_id: z.string(), item_id: z.string() }),
  cuts: z.array(
    z.strictObject({
      product: z.enum(["skin_image", "ui_image"]),
      job_id: z.string(),
      item_ids: z.array(z.string()).min(1),
    }),
  ),
});

export const sheetCompose = defineJob({
  type: `${JOB_NAMESPACE}.sheet_compose`,
  title: "组图生成并切分",
  description: "一次生成整张组图并按交付规格切分。原图独立保存，切分失败后可直接从原图重新切分。",
  kind: "COMPOSITE",
  visibility: "PUBLIC",
  products: ["asset_sheet", "skin_image", "ui_image"],
  execution: "ORCHESTRATED",
  paid: true,
  child_types: [assetSheetGenerate.type, assetSheetSlice.type, assetSheetSliceUi.type],
  errors: ["PIXEL_BUS_SHEET_UNMET", "PIXEL_BUS_SHEET_INTERRUPTED"],
  params,
  examples: [
    {
      title: "美术图与按钮分开切分（需选择画风）",
      params: {
        image: {
          label: "出发套件",
          style: "示例画风件",
          prompt: "浅蓝色软胶玩具，统一光源，透明底",
          cells: [
            { target_slot: "study.bus", prompt: "圆角小巴，正面" },
            { target_product: "ui_image", target_slot: "ui.play", prompt: "圆角启动按钮，无文字" },
          ],
        },
        ui: {
          targets: [
            {
              target_slot: "ui.play",
              frame_width: 96,
              frame_height: 48,
              slice: { top: 12, right: 12, bottom: 12, left: 12 },
            },
          ],
        },
      },
      diagram: {
        edges: [assetSheetSlice, assetSheetSliceUi].map((cut) => ({
          source: `child:${assetSheetGenerate.type}`,
          target: `child:${cut.type}`,
        })),
      },
    },
  ],
  result,
  async run(ctx, p) {
    await ctx.submitChild("generate", assetSheetGenerate.type, p.image, { required: true });
    const generated = (await ctx.awaitChildren(["generate"])).children.generate;
    if (generated?.state !== "SUCCEEDED") throw Error("Missing successful sheet generation");
    const sheets = made.parse(generated.result).items;
    if (sheets.length !== 1) throw Error("Sheet generation must produce exactly one original");
    const original = sheets[0];
    if (!original) throw Error("Missing sheet original");
    const tasks: { key: string; type: string; product: "skin_image" | "ui_image"; input: Record<string, unknown> }[] =
      [];
    if (p.image.cells.some((c) => c.target_product === "skin_image"))
      tasks.push({
        key: "skin",
        type: assetSheetSlice.type,
        product: "skin_image",
        input: AssetSheetSliceParams.parse({ ...p.skin, sliced_from: original.item_id }),
      });
    if (p.image.cells.some((c) => c.target_product === "ui_image"))
      tasks.push({
        key: "ui",
        type: assetSheetSliceUi.type,
        product: "ui_image",
        input: AssetSheetSliceUiParams.parse({ ...p.ui, sliced_from: original.item_id }),
      });
    for (const task of tasks) await ctx.submitChild(task.key, task.type, task.input, { required: false });
    const settled = await ctx.awaitChildren(tasks.map((t) => t.key));
    const cuts: z.output<typeof result>["cuts"] = [];
    const failures: string[] = [];
    let retryable = true;
    for (const task of tasks) {
      const child = settled.children[task.key];
      if (!child) throw Error(`Missing sheet cut ${task.key}`);
      if (child.state !== "SUCCEEDED") {
        retryable &&= child.retryable;
        failures.push(`${task.product} 切分任务 ${child.job_id} ${child.state}（${child.code}）`);
      } else
        cuts.push({
          product: task.product,
          job_id: child.job_id,
          item_ids: made.parse(child.result).items.map((i) => i.item_id),
        });
    }
    if (failures.length)
      return ctx.fail(
        retryable ? "PIXEL_BUS_SHEET_INTERRUPTED" : "PIXEL_BUS_SHEET_UNMET",
        `原图 ${original.item_id} 已保留，生成任务 ${generated.job_id}。${failures.join("；")}。已成功的切分件也已保留，请从此原图重新切分，无需重新生图。`,
      );
    return { sheet: { item_id: original.item_id, job_id: generated.job_id }, cuts };
  },
});
