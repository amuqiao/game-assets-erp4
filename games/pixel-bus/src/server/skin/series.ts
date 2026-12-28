import { choice, defineJob, z } from "@erp4/sdk";
import { JOB_NAMESPACE } from "../../shared/game.ts";
import { bakePlan } from "../bake-plan.ts";
import { productionUsageParam } from "../content-usage.ts";

// 对外按一套外观提交。建模与成图原子登记，组合始终经现有的角色与合同校验。
const recipes = [
  {
    craft: "fleet",
    title: "车辆",
    product: "vehicle_skin",
    builder: "launch_fleet",
    styles: { tour: "旅行巴士", swift: "轻快小巴" },
    source: "751b4ec5641eb8542183a0a46f20488b1c153255259d91208566f35e1916af06",
  },
  {
    craft: "passengers",
    title: "乘客",
    product: "passenger_skin",
    builder: "clay_passengers",
    styles: { default: "经典乘客", kitten: "猫耳乘客" },
    source: "d105e2cd6b7a1579b71c1715c92773e943b9ce858aac969d96db3141636c0643",
  },
] as const;
const items = z.object({ items: z.array(z.object({ item_id: z.string() })) });
export const SERIES_JOBS = recipes.flatMap(({ craft, title, product, builder, styles, source }) => {
  const params = z.strictObject({
    production_usage: productionUsageParam,
    style: choice(styles).meta({ title: title + "款式" }),
    name: z.string().trim().min(1).max(64).meta({ title: "外观名称" }),
  });
  const roles = Object.keys(styles).map((style) => bakePlan({ craft, style }).outputs.map((o) => o.role));
  const first = roles[0];
  if (!first || roles.some((list) => list.join() !== first.join())) throw Error("Inconsistent bake roles");
  const operations = first.map((role) => role.toUpperCase());
  const bake = defineJob({
    type: JOB_NAMESPACE + "." + craft + "_bake",
    kind: "PRODUCTION",
    execution: "LEAF",
    product: "skin_image",
    visibility: "INTERNAL",
    title: title + "建模与烘焙",
    description: "制作同一个模型的全套原图，全部通过校验才登记。",
    max_items: operations.length,
    params,
    model_builder: {
      id: builder,
      version: 1,
      source_sha256: source,
      params: ({ style }) => ({ style }),
      series: {
        operations,
        modelAttributes: ({ name, style }) => ({
          name,
          license: "Pixel Bus 原创，仅供本项目使用。",
          origin: builder + "@1 " + style + " sha256:" + source,
        }),
      },
    },
    errors: ["PIXEL_BUS_SKIN_SELECTION_INVALID"],
    async execute(ctx, { style, production_usage }) {
      const images = ctx.modelSeries;
      const outputs = bakePlan({ craft, style }).outputs;
      if (!images || images.length !== outputs.length) throw Error("Missing model images");
      return {
        items: outputs.map(({ role, width, height, target, frames, layers }, i) => {
          const image = images[i];
          if (!image || image.operation !== role.toUpperCase() || image.width !== width || image.height !== height)
            return ctx.fail("PIXEL_BUS_SKIN_SELECTION_INVALID", "烘焙图角色或尺寸不符合交付合同");
          return {
            attributes: {
              frames,
              frame_width: width / frames,
              target_slot: target,
              production_usage,
              ...(layers.length ? { layers } : {}),
              theme: style,
              usage: title + " · " + ({ drive: "关卡图", portrait: "展示图", shine: "光泽图" }[role] ?? role),
            },
            content: { media_type: "image/png", bytes: image.png },
          };
        }),
      };
    },
  });
  const compose = JOB_NAMESPACE + "." + product + "_compose";
  const root = defineJob({
    type: JOB_NAMESPACE + "." + craft + "_make",
    title: title + "建模并制作整套外观",
    description: "选款后自动建模、烘焙各角色图并组合成可交付的外观。需要部署对应的本机制作镜像。",
    kind: "COMPOSITE",
    products: [product],
    visibility: "PUBLIC",
    execution: "ORCHESTRATED",
    child_types: [bake.type, compose],
    examples: Object.entries(styles).map(([style, name]) => ({
      title: name,
      params: { style, name },
      diagram: { edges: [{ source: `child:${bake.type}`, target: `child:${compose}` }] },
    })),
    params,
    timeout_ms: 900000,
    errors: ["PIXEL_BUS_SKIN_SELECTION_INVALID"],
    result: z.strictObject({ item_id: z.string(), images: z.record(z.string(), z.string()) }),
    async run(ctx, p) {
      await ctx.submitChild("bake", bake.type, p, { required: true });
      const made = (await ctx.awaitChildren(["bake"])).children.bake;
      if (made?.state !== "SUCCEEDED")
        return ctx.fail("PIXEL_BUS_SKIN_SELECTION_INVALID", "制作原图失败，请查看建模任务");
      const produced = items.parse(made.result).items;
      if (produced.length !== first.length) throw Error("Incomplete model images");
      const images = Object.fromEntries(first.map((role, i) => [role, z.string().parse(produced[i]?.item_id)]));
      await ctx.submitChild(
        "compose",
        compose,
        { name: p.name, production_usage: p.production_usage, ...images },
        { required: true },
      );
      const finished = (await ctx.awaitChildren(["compose"])).children.compose;
      if (finished?.state !== "SUCCEEDED")
        return ctx.fail("PIXEL_BUS_SKIN_SELECTION_INVALID", "外观组合失败，原图可在素材库复用");
      return { images, item_id: z.string().parse(items.parse(finished.result).items[0]?.item_id) };
    },
  });
  return [bake, root];
});
