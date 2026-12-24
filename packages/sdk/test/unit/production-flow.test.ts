import { expect, test } from "vitest";
import { choice, defineGame, defineJob, type FlowNode, productionFlow, z } from "../../src/index.ts";

const job = defineJob({
  type: "lab.render",
  title: "生成画作",
  description: "复用原料或生成新图",
  kind: "PLAIN",
  execution: "ORCHESTRATED",
  child_types: ["images.generate", "images.match"],
  steps: [{ key: "restore", title: "还原网格" }],
  params: z.strictObject({ size: choice({ small: "小", large: "大" }) }),
  result: z.unknown(),
  async run() {
    return null;
  },
});
const flow: readonly FlowNode[] = [
  { key: "generate", title: "生成原图", kind: "CHILD", after: [], child_types: ["images.generate"], paid: true },
  { key: "restore", title: "还原网格", kind: "STEP", after: ["generate"] },
  { key: "review", title: "评审", kind: "CHILD", after: ["restore"], child_types: ["images.match"] },
];
const game = (nodes: readonly FlowNode[]) =>
  defineGame({ id: "lab", title: "测试", products: [], jobs: [{ ...job, flow: nodes }] });

test("flows bind existing evidence and snapshots do not share declaration arrays", () => {
  const declaration = game(flow).jobs[0];
  if (!declaration) throw Error("missing job");
  const snapshot = productionFlow(declaration);
  expect(snapshot).toEqual(flow);
  snapshot[1]?.after.push("changed");
  expect(productionFlow(declaration)).toEqual(flow);
});

test.each([
  ["duplicate key", [flow[0], flow[0]]],
  ["missing dependency", [{ ...flow[0], after: ["missing"] }]],
  ["cycle", [{ ...flow[0], after: ["review"] }, flow[2]]],
  ["duplicate dependency", [flow[0], { ...flow[1], after: ["generate", "generate"] }]],
  ["unknown step", [{ ...flow[1], key: "not_a_step", after: [] }]],
  ["unknown child", [{ ...flow[0], child_types: ["images.unknown"] }]],
  ["duplicate child binding", [flow[0], { ...flow[2], after: [], child_types: ["images.generate"] }]],
  ["duplicate child type", [{ ...flow[0], child_types: ["images.generate", "images.generate"] }]],
  ["missing child binding", [{ ...flow[0], child_types: [] }]],
  ["binding on step", [{ ...flow[1], after: [], child_types: ["images.generate"] }]],
  [
    "whole job mixed with step",
    [
      { key: "job", title: "整体", kind: "JOB", after: [] },
      { ...flow[1], after: [] },
    ],
  ],
] as const)("invalid evidence binding fails at game declaration: %s", (_name, nodes) => {
  expect(() => game(nodes as readonly FlowNode[])).toThrow();
});

test("an undeclared flow describes only the whole job rather than guessing child order", () => {
  expect(productionFlow(job)).toEqual([{ key: "execute", title: "生成画作", kind: "JOB", after: [] }]);
});

test("a batch default binds its actual entry type for aggregation", () => {
  const batch = defineJob({
    type: "lab.batch",
    title: "批量",
    description: "多条目",
    kind: "BATCH",
    entry_type: "lab.render",
    params: z.strictObject({}),
    plan: () => [{}],
    select: "ALL",
  });
  expect(productionFlow(batch)).toMatchObject([{ kind: "CHILD", child_types: ["lab.render"], after: [] }]);
});

const production = defineJob({
  type: "lab.art",
  title: "画作",
  description: "画作",
  kind: "PRODUCTION",
  product: "art",
  max_items: 1,
  params: job.params,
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

test("registered production methods must account for every declared step and child type", () => {
  const children = ["images.generate", "images.match"];
  const entry = defineJob({
    type: job.type,
    title: job.title,
    description: job.description,
    params: job.params,
    execution: "ORCHESTRATED",
    steps: [{ key: "restore", title: "还原网格" }],
    child_types: children,
    kind: "PRODUCTION",
    product: "art",
    max_items: 1,
    async run() {
      return { items: [] };
    },
  });
  const register = (nodes: readonly FlowNode[]) =>
    defineGame({
      id: "lab",
      title: "测试",
      products: [],
      jobs: [{ ...entry, flow: nodes }],
      production_methods: [{ type: entry.type }],
    });
  expect(register(flow).jobs).toHaveLength(1);
  expect(() => register(flow.slice(0, 2))).toThrow(/images.match/);
  expect(() => register([{ key: "all", title: "候选", kind: "CHILD", child_types: children, after: [] }])).toThrow(
    /restore/,
  );
});
