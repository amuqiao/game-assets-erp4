// runJob 逐条对应 ADR-0027 §7 的对照表（引擎语义 → 夹具做法），再加 describeJobContract 的接入测试。
import { describe, expect, test } from "vitest";
import {
  attachedInputRoles,
  defineComputeTask,
  defineGame,
  defineJob,
  definePreference,
  defineProduct,
  GameFailure,
  itemRef,
  z,
} from "../../src/index.ts";
import {
  attributeIssuesOf,
  type ChildCall,
  describeJobContract,
  runJob,
  runProduction,
} from "../../src/testing/index.ts";

const tasks = new URL("./fixtures/tasks.ts", import.meta.url).href;
const task = <I, O>(name: string, extra: { transfer?: (input: I) => readonly ArrayBuffer[] } = {}) =>
  defineComputeTask<I, O>({ id: `t.${name}`, file: tasks, export: name, ...extra });
const doubleTask = task<{ n: number }, { n: number }>("double");
const mapTask = task<unknown, unknown>("mapResult");
const bytesTask = task<{ n: number }, { data: Uint8Array }>("bytes");
const lengthTask = task<{ buf: Uint8Array }, { length: number }>("length", {
  transfer: (i) => [i.buf.buffer as ArrayBuffer],
});

const thing = defineProduct({
  id: "thing",
  title: "东西",
  attributes: [
    { name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true },
    { name: "n", title: "数", type: "INTEGER", constraints: { min: 0, max: 100 }, required: true, source: "MEASURED" },
  ],
  title_attribute: "name",
  media: { content: ["text/plain"] },
  sources: [
    { role: "base", title: "底", product: "thing", required: false },
    { role: "extras", title: "附", product: "thing", required: false, many: { min: 0, max: 3 } },
  ],
  default_grades: [{ id: "top", title: "优", groups: [[]] }],
});

const text = new TextEncoder();
const ENTRY = "t.make";

const titled = <S extends z.ZodType>(schema: S) => schema.meta({ title: "字段" });

const jobs = [
  // PLAIN 叶子：记录键序与解析后的参数。
  defineJob({
    type: "t.echo",
    title: "回声",
    description: "返回参数里的键序",
    kind: "PLAIN",
    execution: "LEAF",
    params: z.strictObject({ bag: titled(z.record(z.string(), z.int())).default({}), x: titled(z.int()).default(1) }),
    result: z.strictObject({ keys: z.array(z.string()), x: z.int() }),
    async execute(_ctx, params) {
      return { keys: Object.keys(params.bag), x: params.x };
    },
  }),
  // 结果多一个字段：叶子结果按 result 解析，严格对象拒绝。
  defineJob({
    type: "t.leaky",
    title: "漏字段",
    description: "结果比 schema 多一个字段",
    kind: "PLAIN",
    execution: "LEAF",
    params: z.strictObject({}),
    result: z.strictObject({ ok: z.boolean() }),
    async execute() {
      return { ok: true, extra: 1 } as { ok: boolean };
    },
  }),
  // 解析不幂等：transform 每解析一次加 1。
  defineJob({
    type: "t.flaky",
    title: "不幂等",
    description: "参数解析不幂等",
    kind: "PLAIN",
    execution: "LEAF",
    params: z.strictObject({ n: titled(z.int().transform((v) => v + 1)) }),
    result: z.strictObject({}),
    async execute() {
      return {};
    },
  }),
  // 叶子里的 compute：不是检查点，类型化数组可以；transfer 让调用方缓冲失效。
  defineJob({
    type: "t.leaf_compute",
    title: "叶子计算",
    description: "叶子里调用 compute",
    kind: "PLAIN",
    execution: "LEAF",
    params: z.strictObject({ n: titled(z.int()).default(3) }),
    result: z.strictObject({ doubled: z.int(), size: z.int(), sent: z.int(), detached: z.boolean() }),
    async execute(ctx, params) {
      const doubled = await ctx.compute(doubleTask, { n: params.n });
      const made = await ctx.compute(bytesTask, { n: params.n });
      const buf = new Uint8Array(4).fill(1);
      const sent = await ctx.compute(lengthTask, { buf });
      return {
        doubled: doubled.n,
        size: made.data.byteLength,
        sent: sent.length,
        detached: buf.buffer.byteLength === 0,
      };
    },
  }),
  // 编排：步骤与 compute 是检查点。
  defineJob({
    type: "t.checkpoints",
    title: "检查点",
    description: "编排里的步骤与 compute",
    kind: "COMPOSITE",
    products: [],
    execution: "ORCHESTRATED",
    params: z.strictObject({ what: titled(z.enum(["ok", "date", "undefined-member", "compute-map"])).default("ok") }),
    result: z.strictObject({ value: z.int() }),
    child_types: [],
    async run(ctx, params) {
      if (params.what === "date") await ctx.step("when", async () => ({ at: new Date(0) }));
      if (params.what === "undefined-member") await ctx.step("hole", async () => ({ a: undefined }));
      if (params.what === "compute-map") await ctx.compute(mapTask, {});
      const doubled = await ctx.compute(doubleTask, { n: 21 });
      const stepped = await ctx.step("plain", async () => ({ n: doubled.n }));
      return { value: stepped.n };
    },
  }),
  // 编排：提交子 Job（同游戏 PLAIN、平台类型、PRODUCTION）。
  defineJob({
    type: "t.parent",
    title: "父",
    description: "提交子 Job 并汇总",
    kind: "COMPOSITE",
    products: [],
    execution: "ORCHESTRATED",
    params: z.strictObject({
      plan: titled(z.enum(["both", "undeclared", "required-fail", "optional-fail", "no-stub", "twice"])).default(
        "both",
      ),
    }),
    result: z.strictObject({
      keys: z.array(z.string()),
      evidence_size: z.int(),
      states: z.record(z.string(), z.string()),
    }),
    child_types: ["t.echo", "images.generate", "t.make", "t.unlisted_platform"],
    async run(ctx, params) {
      if (params.plan === "undeclared") await ctx.submitChild("x", "t.leaky", {}, { required: true });
      if (params.plan === "no-stub") await ctx.submitChild("x", "t.unlisted_platform", {}, { required: true });
      await ctx.submitChild("echo", "t.echo", { bag: { bb: 1, a: 2, ccc: 3 } }, { required: true });
      if (params.plan === "twice") await ctx.submitChild("echo", "t.echo", {}, { required: true });
      await ctx.submitChild("image", "images.generate", { prompt: "p" }, { required: params.plan === "required-fail" });
      await ctx.submitChild("make", ENTRY, { name: "m" }, { required: false });
      const { children } = await ctx.awaitChildren(["echo", "image", "make"]);
      const echo = children.echo;
      const image = children.image;
      const evidenceId =
        image?.state === "SUCCEEDED" ? (image.result as { evidence_id: string }).evidence_id : undefined;
      const evidence = evidenceId === undefined ? undefined : await ctx.readEvidence(evidenceId);
      return {
        keys: echo?.state === "SUCCEEDED" ? (echo.result as { keys: string[] }).keys : [],
        evidence_size: evidence?.content.byteLength ?? 0,
        states: Object.fromEntries(Object.entries(children).map(([key, child]) => [key, child.state])),
      };
    },
  }),
  // PRODUCTION：平台保留键、按绑定的件 id 读输入、产出属性。
  defineJob({
    type: ENTRY,
    title: "做东西",
    description: "产出一件东西",
    kind: "PRODUCTION",
    product: "thing",
    inputs: ["base", "extras"],
    max_items: 2,
    preferences: { allowed: ["big", "small"], default: "big" },
    execution: "LEAF",
    params: z.strictObject({
      name: titled(z.string()).default("thing"),
      base: titled(itemRef("thing")).optional(),
      extras: titled(z.array(itemRef("thing"))).optional(),
      bad_attribute: titled(z.boolean()).default(false),
    }),
    async execute(ctx, params) {
      const base = await ctx.readOptionalInput("base");
      const first = await ctx.readOptionalInput("extras", 0);
      const n =
        (base === null ? 0 : (base.attributes.n as number)) + (first === null ? 0 : (first.attributes.n as number));
      return {
        items: [
          {
            attributes: params.bad_attribute ? { name: params.name, n: 101 } : { name: params.name, n },
            content: { bytes: text.encode(`${params.name}:${n}:${ctx.seed()}`), media_type: "text/plain" },
          },
        ],
      };
    },
  }),
  defineJob({
    type: "t.batch",
    title: "批量",
    description: "按个数计划条目",
    kind: "BATCH",
    entry_type: ENTRY,
    select: "ALL",
    params: z.strictObject({ count: titled(z.int().min(1).max(3)).default(2) }),
    plan: (params) => Array.from({ length: params.count }, (_, i) => ({ name: `b${i}` })),
  }),
];

const game = defineGame({
  id: "t-game",
  title: "测试",
  products: [thing],
  jobs,
  preferences: ["big", "small"].map((id) =>
    definePreference({ id, title: id, description: id, rank: (candidates) => candidates.map((_, index) => index) }),
  ),
});

const item = (id: string, n: number) => ({
  item_id: id,
  product: "thing",
  attributes: { name: id, n },
  content: text.encode(id),
  media_type: "text/plain",
});

describe("参数受理与开跑各解析一次，中间经 jsonb", () => {
  test("object keys reach the game in jsonb order (shorter first, then bytewise)", async () => {
    // 键 "bb" 比 "a" 长，"ccc" 最长；jsonb 先比长度。record 的键序是游戏能看到的唯一键序。
    const run = await runJob(game, "t.echo", { bag: { ccc: 3, bb: 1, a: 2 } });
    expect(run.result).toEqual({ keys: ["a", "bb", "ccc"], x: 1 });
  });

  test("defaults are filled and the parameters the game saw are returned", async () => {
    const run = await runJob(game, "t.echo", {});
    expect(run.params).toEqual({ bag: {}, x: 1 });
  });

  test("a parse that changes its own output is refused", async () => {
    await expect(runJob(game, "t.flaky", { n: 1 })).rejects.toThrow("parsing its parameters twice");
  });

  test("invalid parameters are refused by the schema, unknown keys too", async () => {
    await expect(runJob(game, "t.echo", { x: "no" })).rejects.toThrow();
    await expect(runJob(game, "t.echo", { stray: 1 })).rejects.toThrow();
  });

  test("an undeclared Job type and a BATCH type are not run", async () => {
    await expect(runJob(game, "t.nope", {})).rejects.toThrow("declares no Job type");
    await expect(runJob(game, "t.batch", {})).rejects.toThrow("BATCH");
  });
});

describe("PRODUCTION 参数带平台保留键", () => {
  test("preference defaults from the declaration and target_grade is accepted", async () => {
    const run = await runProduction(game, ENTRY, { name: "x", target_grade: "top" });
    expect(run.params).toMatchObject({ preference: "big", target_grade: "top", name: "x" });
  });

  test("a preference outside the allowed ones is refused", async () => {
    await expect(runJob(game, ENTRY, { preference: "medium" })).rejects.toThrow();
  });

  test("inputs are read by the item id bound in the parameters", async () => {
    const run = await runProduction(
      game,
      ENTRY,
      { base: "b", extras: ["e1", "e2"] },
      { inputs: { base: [item("b", 5)], extras: [item("e1", 7), item("e2", 9)] } },
    );
    expect(run.output.items[0]?.attributes.n).toBe(12);
  });

  test("a bound item that was not given ends the Job with JOB_INPUT_MISSING", async () => {
    await expect(runJob(game, ENTRY, { base: "gone" }, { inputs: { base: [] } })).rejects.toMatchObject({
      code: "JOB_INPUT_MISSING",
    });
  });

  test("an unbound optional role reads null", async () => {
    const run = await runProduction(game, ENTRY, {});
    expect(run.output.items[0]?.attributes.n).toBe(0);
  });

  test("the item passed to the game is a copy: the test's own bytes are untouched", async () => {
    const given = item("b", 1);
    const run = await runProduction(game, ENTRY, { base: "b" }, { inputs: { base: [given] } });
    expect(run.output.items).toHaveLength(1);
    expect(given.content).toEqual(text.encode("b"));
  });
});

describe("叶子 PLAIN 结果按 result 解析", () => {
  test("a result with an unknown field is refused", async () => {
    await expect(runJob(game, "t.leaky", {})).rejects.toThrow("does not match its schema");
  });
});

describe("compute 在线程池执行：按 task.file 导入，按 transfer 让缓冲失效", () => {
  test("a leaf runs the task file's export; a typed-array result is fine (not a checkpoint)", async () => {
    const run = await runJob(game, "t.leaf_compute", { n: 4 });
    expect(run.result).toMatchObject({ doubled: 8, size: 4 });
  });

  test("the transferred buffer is detached on the caller's side after the call", async () => {
    const run = await runJob(game, "t.leaf_compute", {});
    expect(run.result).toMatchObject({ sent: 4, detached: true });
  });

  test("a missing export is an error", async () => {
    const bad = defineComputeTask<unknown, unknown>({ id: "t.missing", file: tasks, export: "nope" });
    const missing = defineGame({
      ...game,
      jobs: [
        defineJob({
          type: "t.bad_compute",
          title: "坏任务",
          description: "任务文件没有这个导出",
          kind: "PLAIN",
          execution: "LEAF",
          params: z.strictObject({}),
          result: z.strictObject({}),
          async execute(ctx) {
            await ctx.compute(bad, {});
            return {};
          },
        }),
      ],
    });
    await expect(runJob(missing, "t.bad_compute", {})).rejects.toThrow("No handler function nope");
  });
});

describe("编排步骤与 compute 是检查点：结果须是纯 JSON", () => {
  test("steps and compute are recorded in order and their results flow through", async () => {
    const run = await runJob(game, "t.checkpoints", {});
    expect(run.result).toEqual({ value: 42 });
    expect(run.steps).toEqual(["compute:t.double", "plain"]);
  });

  test.each([
    ["date", 'Step "when"'],
    ["undefined-member", 'Step "hole"'],
    ["compute-map", "compute:t.mapResult"],
  ] as const)("%s is refused", async (what, message) => {
    await expect(runJob(game, "t.checkpoints", { what })).rejects.toThrow(message);
  });
});

describe("子 Job", () => {
  const stubs = {
    "images.generate": async () => ({
      result: { evidence_id: "ev-1" },
      evidence: [{ id: "ev-1", media_type: "image/png", content: new Uint8Array(9) }],
    }),
    [ENTRY]: async (call: ChildCall) => ({ result: { items: [{ name: call.params.name }] } }),
  };

  test("a same-game PLAIN child runs for real (params through jsonb), stubs answer the others, evidence is readable", async () => {
    const run = await runJob(game, "t.parent", {}, { stubs });
    expect(run.result).toEqual({
      keys: ["a", "bb", "ccc"],
      evidence_size: 9,
      states: { echo: "SUCCEEDED", image: "SUCCEEDED", make: "SUCCEEDED" },
    });
    expect(run.executed).toEqual(["t.echo", "t.parent"]);
    expect(run.submitted.map((c) => c.path)).toEqual(["echo", "image", "make"]);
  });

  test("the stub of a PRODUCTION child gets the admitted parameters (platform keys included)", async () => {
    const seen: ChildCall[] = [];
    await runJob(
      game,
      "t.parent",
      {},
      {
        stubs: {
          ...stubs,
          [ENTRY]: async (c) => {
            seen.push(c);
            return { result: {} };
          },
        },
      },
    );
    expect(seen[0]?.params).toMatchObject({ name: "m", preference: "big" });
  });

  test("a type outside child_types is refused", async () => {
    await expect(runJob(game, "t.parent", { plan: "undeclared" }, { stubs })).rejects.toThrow(
      "t.leaky is not a child type of t.parent",
    );
  });

  test("a platform or PRODUCTION child without a stub fails", async () => {
    await expect(runJob(game, "t.parent", { plan: "no-stub" }, { stubs })).rejects.toThrow(
      "no stub for t.unlisted_platform",
    );
    await expect(
      runJob(game, "t.parent", {}, { stubs: { "images.generate": stubs["images.generate"] } }),
    ).rejects.toThrow(`no stub for ${ENTRY}`);
  });

  test("a stub for a type that runs for real is refused", async () => {
    await expect(
      runJob(game, "t.parent", {}, { stubs: { ...stubs, "t.echo": async () => ({ result: {} }) } }),
    ).rejects.toThrow("runs for real");
  });

  test("a call key submitted twice is refused", async () => {
    await expect(runJob(game, "t.parent", { plan: "twice" }, { stubs })).rejects.toThrow("submitted twice");
  });

  test("a failed required child ends the attempt with JOB_CHILD_FAILED (detail: the call key)", async () => {
    const failing = { ...stubs, "images.generate": async () => ({ failed: "IMAGE_PROVIDER_DOWN" }) };
    const error = await runJob(game, "t.parent", { plan: "required-fail" }, { stubs: failing }).catch((e) => e);
    expect(error).toBeInstanceOf(GameFailure);
    expect(error).toMatchObject({ code: "JOB_CHILD_FAILED", detail: "image" });
  });

  test("a failed optional child is handed to the code as an outcome", async () => {
    const failing = { ...stubs, "images.generate": async () => ({ failed: "IMAGE_PROVIDER_DOWN" }) };
    const run = await runJob(game, "t.parent", { plan: "optional-fail" }, { stubs: failing });
    expect(run.result).toMatchObject({ evidence_size: 0, states: { image: "FAILED" } });
  });

  test("a child's result is rewritten, or the child made to fail, by call key", async () => {
    const rewritten = await runJob(
      game,
      "t.parent",
      {},
      { stubs, overrides: { echo: { rewrite: (r) => ({ ...(r as object), keys: ["z"] }) } } },
    );
    expect(rewritten.result).toMatchObject({ keys: ["z"] });
    // 也可以给函数，按子 Job 的类型与调用键决定；rewrite 能读到子 Job 的调用（只读）。
    const byCall = await runJob(
      game,
      "t.parent",
      {},
      {
        stubs,
        overrides: (call) =>
          call.type === "t.echo" ? { rewrite: (r) => ({ ...(r as object), keys: [call.callKey] }) } : undefined,
      },
    );
    expect(byCall.result).toMatchObject({ keys: ["echo"] });
    const error = await runJob(game, "t.parent", {}, { stubs, overrides: { echo: { fail: "T_GAME_X" } } }).catch(
      (e) => e,
    );
    expect(error).toMatchObject({ code: "JOB_CHILD_FAILED", detail: "echo" });
  });
});

describe("产出件的属性检查与 items 共用一份", () => {
  test("a value outside the declared constraints is reported", () => {
    expect(attributeIssuesOf(thing, { name: "x", n: 101 }).map((i) => i.code)).toEqual(["OUT_OF_RANGE"]);
    expect(attributeIssuesOf(thing, { n: 1, extra: 1 }).map((i) => i.code)).toEqual(["UNKNOWN_ATTRIBUTE", "REQUIRED"]);
  });
});

describe("describeJobContract 的参数检查", () => {
  test("an unknown Job type or a duplicate case name is refused when the cases are collected", () => {
    expect(() => describeJobContract(game, [{ name: "a", type: "t.nope", params: {} }])).toThrow("unknown Job type");
    expect(() =>
      describeJobContract(game, [
        { name: "a", type: "t.echo", params: {} },
        { name: "a", type: "t.echo", params: {} },
      ]),
    ).toThrow("duplicate case name");
  });
});

// 对测试游戏本身跑接入测试（去掉故意出错的类型）：生成的用例也是这个文件的测试。
const contractStubs = {
  "images.generate": async () => ({
    result: { evidence_id: "e" },
    evidence: [{ id: "e", media_type: "image/png", content: new Uint8Array(1) }],
  }),
  [ENTRY]: async () => ({ result: {} }),
};
describeJobContract(defineGame({ ...game, jobs: game.jobs.filter((j) => !["t.leaky", "t.flaky"].includes(j.type)) }), [
  { name: "echo", type: "t.echo", params: { bag: { b: 1 } } },
  { name: "leaf compute", type: "t.leaf_compute", params: {} },
  { name: "checkpoints", type: "t.checkpoints", params: {} },
  { name: "parent", type: "t.parent", params: {}, stubs: contractStubs },
  { name: "make", type: ENTRY, params: { base: "b" }, inputs: { base: [item("b", 2)] } },
  { name: "batch", type: "t.batch", params: { count: 2 } },
]);

// 随附输入（ADR-0042 §6）：顶层单件件引用所属产品里 `propagate` 的来源角色并入输入，`readInput("<参数>.<角色>", i)` 读。
describe("随附输入按 <参数>.<来源角色> 读", () => {
  const picture = defineProduct({
    id: "picture",
    title: "图",
    attributes: [{ name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true }],
    title_attribute: "name",
    media: { content: ["text/plain"] },
  });
  const look = defineProduct({
    id: "look",
    title: "画风",
    attributes: [{ name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true }],
    title_attribute: "name",
    media: { content: ["text/plain"] },
    sources: [
      { role: "refs", title: "参考", product: "picture", required: true, many: { min: 1, max: 4 }, propagate: true },
      { role: "note", title: "备注", product: "picture", required: false },
    ],
  });
  const make = defineJob({
    type: "t.paint",
    title: "画",
    description: "读画风的参考",
    kind: "PRODUCTION",
    product: "picture",
    max_items: 1,
    execution: "LEAF",
    params: z.strictObject({ look: itemRef("look").optional().meta({ title: "画风" }) }),
    async execute(ctx) {
      const first = await ctx.readOptionalInput("look.refs", 0);
      const second = await ctx.readOptionalInput("look.refs", 1);
      const name = [first, second].map((i) =>
        i === null ? "-" : `${new TextDecoder().decode(i.content)}:${i.sha256.slice(0, 8)}`,
      );
      return {
        items: [
          { attributes: { name: name.join(",") }, content: { bytes: text.encode("x"), media_type: "text/plain" } },
        ],
      };
    },
  });
  const paintGame = defineGame({
    id: "paint",
    title: "画",
    products: [picture, look],
    jobs: [make],
  });
  const ref = (id: string) => ({
    item_id: id,
    product: "picture",
    attributes: { name: id },
    content: text.encode(id),
    media_type: "text/plain",
  });

  test("attachedInputRoles lists only propagate roles of single top-level references", () => {
    expect(attachedInputRoles(paintGame.products, make.params)).toEqual([
      { role: "look.refs", parameter: "look", product: "look", source: "refs", many: true },
    ]);
  });

  test("the attached items are read in the given order, with their digest", async () => {
    const run = await runProduction(
      paintGame,
      "t.paint",
      { look: "l1" },
      { inputs: { "look.refs": [ref("a"), ref("b")] } },
    );
    expect(run.output.items[0]?.attributes.name).toBe("a:ca978112,b:3e23e816");
  });

  test("without the reference nothing is attached", async () => {
    const run = await runProduction(paintGame, "t.paint", {});
    expect(run.output.items[0]?.attributes.name).toBe("-,-");
  });
});
