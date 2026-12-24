import { expect, test } from "vitest";
import { choice, defineGame, defineJob, z } from "../../src/index.ts";

const production = defineJob({
  type: "lab.art",
  title: "画作",
  description: "画作",
  kind: "PRODUCTION",
  product: "art",
  max_items: 1,
  params: z.strictObject({ size: choice({ small: "小", large: "大" }) }),
  execution: "LEAF",
  async execute() {
    return { items: [] };
  },
});
const axis = {
  key: "size",
  title: "尺寸",
  parameter: "size",
  values: [
    { value: "small", title: "小" },
    { value: "large", title: "大" },
  ],
};
const withAxis = (value: typeof axis) =>
  defineGame({
    id: "lab",
    title: "测试",
    products: [],
    jobs: [production],
    production_methods: [{ type: production.type, primary_product_id: "art", axis: value }],
  });

test("capability axis must agree with the real parameter enum", () => {
  expect(withAxis(axis).production_methods?.[0]?.axis).toEqual(axis);
  for (const changed of [
    { ...axis, parameter: "missing" },
    { ...axis, values: axis.values.slice(0, 1) },
    { ...axis, values: [...axis.values, { value: "other", title: "其他" }] },
    { ...axis, values: [axis.values[0], axis.values[0]] as typeof axis.values },
  ])
    expect(() => withAxis(changed)).toThrow(/production axis/);
});

test("shared capability dimensions reject conflicting titles across methods", () => {
  const other = { ...production, type: "lab.other" };
  const define = (changed: typeof axis) =>
    defineGame({
      id: "lab",
      title: "测试",
      products: [],
      jobs: [production, other],
      production_methods: [
        { type: production.type, primary_product_id: "art", axis },
        { type: other.type, primary_product_id: "art", axis: changed },
      ],
    });
  expect(() => define({ ...axis, title: "冲突" })).toThrow(/Conflicting production axis/);
  expect(() => define({ ...axis, values: axis.values.map((v) => ({ ...v, title: "冲突" })) })).toThrow(
    /Conflicting production axis value/,
  );
});
