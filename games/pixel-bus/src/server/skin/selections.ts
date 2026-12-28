// 可独立选用的一套外观，生产任务固定角色来源。换图会产生新成品，未改角色复用原件。

import {
  type Condition,
  canonicalJson,
  defineJob,
  defineProduct,
  defineSlotSpec,
  itemRef,
  type ProductDeclaration,
  z,
} from "@erp4/sdk";
import { SKIN_SELECTION_FORMAT } from "../../shared/formats.ts";
import { JOB_NAMESPACE } from "../../shared/game.ts";
import {
  contentUsage,
  formalContentConditions,
  inheritedProductionUsageParam,
  stockUsageAttribute,
} from "../content-usage.ts";
import definition from "../export/contract.json" with { type: "json" };
import { SKIN_SLOT_SPEC, skinShapeConditions } from "./slot-spec.ts";

const name = z.string().trim().min(1).max(80).meta({ title: "成品名称" });
const definitions = [
  { id: "vehicle_skin", title: "车辆外观", roles: ["drive", "portrait"] },
  { id: "passenger_skin", title: "乘客外观", roles: ["drive", "portrait", "shine"] },
] as const;
const labels: Record<string, string> = { drive: "关卡图", portrait: "展示图", shine: "光泽图" };

export const SKIN_SELECTION_PRODUCTS: ProductDeclaration[] = definitions.map(({ id, title, roles }) =>
  defineProduct({
    id,
    title,
    description: "一次选择整套外观，固定每个交付角色。只更新展示图时重新组合并复用原关卡图。",
    attributes: [
      stockUsageAttribute,
      {
        name: "name",
        title: "名称",
        type: "STRING",
        source: "GIVEN",
        required: true,
        key: true,
        constraints: { min_length: 1, max_length: 80 },
      },
    ],
    title_attribute: "name",
    summary_attributes: ["production_usage"],
    media: {
      content: ["application/json"],
      max_bytes: 4096,
      fields: [
        { key: "name", title: "成品名称" },
        { key: "roles", title: "交付角色" },
      ],
    },
    sources: ["portrait", ...roles.filter((role) => role !== "portrait")].map((role) => ({
      role,
      title: labels[role] as string,
      product: "skin_image",
      required: true,
      required_on_restore: true,
      production_only: true,
    })),
    delivery_roles: roles.map((role) => ({ role, source: role })),
    slot_spec: defineSlotSpec({
      schema: z.strictObject({
        outputs: z.strictObject(Object.fromEntries(roles.map((role) => [role, SKIN_SLOT_SPEC.schema]))),
      }),
      conditions(spec) {
        return [
          ...formalContentConditions,
          ...Object.entries(spec.outputs).flatMap(([role, value]) =>
            SKIN_SLOT_SPEC.conditions(value).map((c): Condition => ({ ...c, attribute: role + "." + c.attribute })),
          ),
        ];
      },
    }),
    validate_content(content, attributes) {
      let document: unknown;
      try {
        document = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(content));
      } catch (error) {
        if (error instanceof SyntaxError || error instanceof TypeError) return ["外观组合文档无法读取"];
        throw error;
      }
      const parsed = z
        .strictObject({ format: z.literal(SKIN_SELECTION_FORMAT), name, roles: z.array(z.string()) })
        .safeParse(document);
      return parsed.success &&
        parsed.data.name === attributes.name &&
        JSON.stringify(parsed.data.roles) === JSON.stringify(roles)
        ? []
        : ["外观组合名称或固定角色与产品不一致"];
    },
    appearance: { icon: "STAR", color: "LIME" },
  }),
);

export const SKIN_SELECTION_JOBS = definitions.map(({ id, title, roles }) =>
  defineJob({
    type: `${JOB_NAMESPACE}.${id}_compose`,
    title: title + "组合",
    description: "选择局内图、展示图等已有素材，组合成一套可整体交付的外观。",
    kind: "PRODUCTION",
    visibility: "PUBLIC",
    product: id,
    execution: "LEAF",
    max_items: 1,
    paid: false,
    errors: ["PIXEL_BUS_USAGE_NOT_ALLOWED", "PIXEL_BUS_SKIN_SELECTION_INVALID"],
    inputs: [...roles],
    params: z.strictObject({
      name,
      production_usage: inheritedProductionUsageParam,
      ...Object.fromEntries(
        roles.map((role) => [
          role,
          itemRef("skin_image").meta({ title: labels[role] as string, "x-image-preview": true }),
        ]),
      ),
    }),
    async execute(ctx, p) {
      const candidates = definition.selections.filter((s) => s.product_id === id);
      if (!candidates.length) throw Error("Missing skin product specification");
      const ids = new Set<string>();
      const inputs = new Map<string, Awaited<ReturnType<typeof ctx.readInput>>>();
      for (const role of roles) {
        const item = await ctx.readInput(role);
        if (ids.has(item.item_id)) return ctx.fail("PIXEL_BUS_SKIN_SELECTION_INVALID", "每个外观角色应选择独立原件");
        ids.add(item.item_id);
        inputs.set(role, item);
      }
      // 一套角色须完整符合至少一个登记位置，不能把不同位置的局部条件拼起来，也不能取同产品第一条规格。
      const compatible = candidates.some((selection) =>
        roles.every((role) => {
          const item = inputs.get(role);
          if (!item) throw Error("Missing bound skin role");
          const key = (selection.outputs as Record<string, string>)[role];
          const slot = definition.slots.find((s) => s.name === key);
          if (!slot) throw Error("Missing skin role specification");
          const conditions = skinShapeConditions(SKIN_SLOT_SPEC.schema.parse(slot.spec));
          const valid = conditions.every((condition) => {
            if (condition.op === "EXISTS") return item.attributes[condition.attribute] !== undefined;
            if (condition.op === "EQ")
              return canonicalJson(item.attributes[condition.attribute]) === canonicalJson(condition.value);
            throw Error("Unsupported skin role condition");
          });
          const target = String(item.attributes.target_slot);
          const targetValid =
            role === "portrait"
              ? target.startsWith(id === "vehicle_skin" ? "fleet." : "passengers.") && target.endsWith(".portrait")
              : target === ("target" in slot ? slot.target : slot.name);
          return item.product === "skin_image" && item.media_type === "image/png" && valid && targetValid;
        }),
      );
      if (!compatible)
        return ctx.fail("PIXEL_BUS_SKIN_SELECTION_INVALID", "角色图片的用途或整套规格不符合任何登记位置");
      return {
        items: [
          {
            attributes: { name: p.name, production_usage: contentUsage(p.production_usage, [...inputs.values()]) },
            content: {
              media_type: "application/json",
              bytes: new TextEncoder().encode(JSON.stringify({ format: SKIN_SELECTION_FORMAT, name: p.name, roles })),
            },
          },
        ],
      };
    },
  }),
);
