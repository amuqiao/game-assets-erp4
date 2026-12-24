import { expect, test, vi } from "vitest";
import {
  defineGame,
  type JobExample,
  JobExampleSchema,
  jsonSchemaOf,
  type PlainJobDeclaration,
  z,
} from "../../src/index.ts";

const run = vi.fn(async () => ({}));
const job = {
  type: "lab.paint",
  title: "绘制",
  description: "按示例绘制",
  kind: "PLAIN",
  execution: "ORCHESTRATED",
  params: z.strictObject({ count: z.coerce.number().int().positive().default(1) }),
  result: z.strictObject({}),
  steps: [
    { key: "prepare", title: "准备" },
    { key: "finish", title: "完成" },
  ],
  child_types: ["images.generate"],
  run,
} satisfies PlainJobDeclaration;
const example = {
  title: "单张",
  params: { count: "2" },
  diagram: {
    edges: [
      { source: "step:prepare", target: "child:images.generate" },
      { source: "child:images.generate", target: "step:finish" },
    ],
  },
} as const;
const register = (examples: readonly JobExample[] | undefined) =>
  defineGame({
    id: "lab",
    title: "测试",
    products: [],
    jobs: [{ ...job, ...(examples === undefined ? {} : { examples }) }],
  });

test("examples validate against parameter input without execution or normalizing the declaration", () => {
  const game = register([example, { title: "默认参数", params: {} }]);
  expect(game.jobs[0]?.examples).toEqual([example, { title: "默认参数", params: {} }]);
  expect(game.jobs[0]?.examples?.[0]?.params.count).toBe("2");
  expect(game.jobs[0]?.examples?.[1]?.params).toEqual({});
  expect(run).not.toHaveBeenCalled();
  expect(register(undefined).jobs[0]?.examples).toBeUndefined();
});

test("example parameters must satisfy the actual input schema and be JSON values", () => {
  for (const params of [
    { count: -1 },
    { count: "bad" },
    { count: 2, extra: true },
    { count: undefined },
    { count: Infinity },
  ])
    expect(() => register([{ ...example, params }])).toThrow(/Invalid job example: lab.paint/);
});

test("example titles are nonempty and unique within a type", () => {
  expect(() => register([{ ...example, title: "  " }])).toThrow(/Invalid job example/);
  expect(() => register([example, { title: " 单张 ", params: {} }])).toThrow(/Invalid job example/);
});

test("diagram references must exist and edges cannot duplicate or form cycles", () => {
  const edge = example.diagram.edges[0];
  for (const edges of [
    [{ source: "step:missing", target: "child:images.generate" }],
    [{ source: "step:prepare", target: "child:images.other" }],
    [{ source: "prepare", target: "step:finish" }],
    [edge, edge],
    [{ source: "step:prepare", target: "step:prepare" }],
    [edge, { source: "child:images.generate", target: "step:prepare" }],
  ])
    expect(() => register([{ ...example, diagram: { edges } }])).toThrow(/Invalid job example/);
  expect(
    register([
      { title: "局部说明", params: {}, diagram: { edges: [{ source: "step:prepare", target: "step:finish" }] } },
    ]).jobs[0]?.examples,
  ).toHaveLength(1);
});

test("a leaf cannot describe calling a child and schema metadata remains serializable", () => {
  const { child_types: _children, run: _run, ...base } = job;
  expect(() =>
    defineGame({
      id: "lab",
      title: "测试",
      products: [],
      jobs: [
        {
          ...base,
          execution: "LEAF",
          examples: [example],
          async execute() {
            return {};
          },
        },
      ],
    }),
  ).toThrow(/Invalid job example/);
  expect(jsonSchemaOf(JobExampleSchema)).toMatchObject({
    $defs: {
      JobExample: {
        properties: { title: { type: "string" }, params: { type: "object" }, diagram: { type: "object" } },
      },
    },
  });
});
