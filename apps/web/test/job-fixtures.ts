// Job fixtures for 新建生产, 生产记录, Job 详情 and 首页 (ADR-0037 §1): card-lab's Job types with their parameter schemas
// as the game declares them, its presets, and Jobs in every shape the pages show — a production Job with ranked
// outputs, a batch with its children, a running one, a failed one. Checked against the contract with `satisfies`.
import type { components } from "@erp4/api-types";
import { jobType, page } from "./fixtures.ts";
import { itemId } from "./item-fixtures.ts";

type Schemas = components["schemas"];
type Job = Schemas["Job"];

const PRODUCTION_RESULT = {
  type: "object",
  properties: { items: { type: "array" } },
  required: ["items"],
};

export const DRAW = jobType("card_lab.card_draw", "抽卡", {
  kind: "PRODUCTION",
  product_ids: ["card"],
  description: "按种子抽 1～5 张卡",
  steps: [{ key: "shuffle", title: "洗牌" }],
  params_schema: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: {
      seed: { title: "种子", type: "integer", minimum: 0, maximum: 4294967295 },
      count: { default: 1, title: "张数", type: "integer", minimum: 1, maximum: 5 },
      element: {
        title: "元素",
        type: "string",
        oneOf: [
          { type: "string", const: "fire", title: "火" },
          { type: "string", const: "water", title: "水" },
          { type: "string", const: "earth", title: "土" },
          { type: "string", const: "air", title: "风" },
        ],
      },
      preference: { default: "strongest", type: "string", enum: ["strongest", "cheapest"] },
      target_grade: { type: "string", "x-ref": { kind: "GRADE", product: "card" } },
    },
    additionalProperties: false,
  },
  result_schema: PRODUCTION_RESULT,
  preferences: {
    allowed: [
      { id: "strongest", title: "最强优先", description: "攻击 − 费用从高到低" },
      { id: "cheapest", title: "最便宜优先", description: "费用从低到高" },
    ],
    default: "strongest",
  },
  max_items: 5,
});

export const COMBO_MAKE = jobType("card_lab.combo_make", "组合两张卡", {
  kind: "PRODUCTION",
  product_ids: ["combo"],
  inputs: [
    { role: "lead", product_id: "card" },
    { role: "support", product_id: "card" },
  ],
  params_schema: {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: {
      title: { type: "string", minLength: 1, maxLength: 40, title: "名称" },
      lead: { type: "string", "x-ref": { kind: "ITEM", product: "card" }, title: "主卡" },
      support: { type: "string", "x-ref": { kind: "ITEM", product: "card" }, title: "辅卡" },
    },
    required: ["title", "lead", "support"],
    additionalProperties: false,
  },
  result_schema: PRODUCTION_RESULT,
  max_items: 1,
});

export const DRAW_BATCH = jobType("card_lab.card_draw_batch", "批量抽卡", {
  kind: "BATCH",
  product_ids: ["card"],
  execution: "ORCHESTRATED",
  child_types: ["card_lab.card_draw"],
  params_schema: {
    type: "object",
    properties: { seed: { type: "integer", title: "起始种子" } },
    required: ["seed"],
  },
});

export const INTERNAL_TYPE = jobType("card.sweep", "清扫", { visibility: "INTERNAL" });

export const CARD_LAB_JOB_TYPES = page([DRAW, COMBO_MAKE, DRAW_BATCH, INTERNAL_TYPE]);

export const PRESETS = page([
  {
    key: "draw_five",
    title: "抽 5 张卡",
    description: "固定种子 1 抽 5 张",
    job_type: "card_lab.card_draw",
    params: { seed: 1, count: 5 },
    fill: [],
  },
  {
    key: "draw_element",
    title: "按元素抽卡",
    description: "元素由你填",
    job_type: "card_lab.card_draw",
    params: { count: 5 },
    fill: ["element"],
  },
]) satisfies Schemas["PresetPage"];

/** UUID-shaped Job ids. */
export const jobId = (n: number) => `01a22540-0000-7000-8000-${String(n).padStart(12, "0")}`;

const ACTIONS_DONE = {
  retry: { allowed: false, reason_code: "JOB_NOT_RETRYABLE", reason: "不能重试" },
  cancel: { allowed: false, reason_code: "JOB_ALREADY_FINISHED", reason: "Job 已结束" },
  set_handled: { allowed: false, reason_code: "JOB_NOT_HANDLEABLE", reason: "M5" },
  rerun: { allowed: true },
} satisfies Job["actions"];

export const job = (n: number, extra: Partial<Job> = {}): Job => ({
  id: jobId(n),
  type: "card_lab.card_draw",
  state: "SUCCEEDED",
  source: "WORKBENCH",
  source_ref: null,
  parent_job_id: null,
  root_job_id: extra.root_job_id ?? jobId(n),
  call_key: null,
  child_count: 0,
  target: null,
  params: { seed: 1, count: 3 },
  basis: {},
  inputs: [],
  outputs: { count: 0, first: null },
  result: null,
  failure: null,
  attempt: 1,
  progress: null,
  cost: null,
  priority: 5,
  idempotency_key: null,
  handled: false,
  created_at: "2026-11-29T02:40:00.000Z",
  started_at: "2026-11-29T02:40:00.100Z",
  finished_at: "2026-11-29T02:40:01.300Z",
  actions: ACTIONS_DONE,
  ...extra,
});

/** A production Job: three cards ranked by preference, the first recommended, card 2 missed the target grade. */
export const DRAW_JOB = job(1, {
  params: { seed: 1, count: 3, target_grade: "casual" },
  outputs: { count: 3, first: { ref_kind: "ITEM", ref_id: itemId(1) } },
  result: {
    items: [
      { item_id: itemId(2), rank: 2, recommended: false, matched: false },
      { item_id: itemId(1), rank: 1, recommended: true, matched: true },
      { item_id: itemId(3), rank: 3, recommended: false, matched: true },
    ],
  },
});

/** A batch with three entries: five items selected, one reused item gone. */
export const BATCH_JOB = job(2, {
  type: "card_lab.card_draw_batch",
  source: "CLI",
  child_count: 3,
  params: { seed: 100 },
  outputs: { count: 2, first: { ref_kind: "ITEM", ref_id: itemId(3) } },
  result: {
    entries: [0, 1, 2].map((index) => ({
      index,
      call_key: `entry:${index}`,
      job_id: jobId(20 + index),
      state: "SUCCEEDED",
    })),
    selected: [itemId(3), itemId(2)],
    unavailable: [itemId(99)],
  },
});

export const BATCH_CHILDREN = [0, 1, 2].map((index) =>
  job(20 + index, {
    source: "JOB",
    parent_job_id: jobId(2),
    root_job_id: jobId(2),
    call_key: `entry:${index}`,
    outputs: { count: 1, first: { ref_kind: "ITEM", ref_id: itemId(index + 1) } },
    actions: {
      ...ACTIONS_DONE,
      cancel: { allowed: false, reason_code: "JOB_NOT_CANCELABLE", reason: "只能取消根 Job" },
    },
  }),
);

/** A batch where no entry met the grade: it succeeded with nothing selected. */
export const EMPTY_BATCH_JOB = job(3, {
  type: "card_lab.card_draw_batch",
  child_count: 1,
  result: { entries: [], selected: [], unavailable: [] },
});

export const RUNNING_JOB = job(4, {
  state: "RUNNING",
  finished_at: null,
  actions: {
    ...ACTIONS_DONE,
    cancel: { allowed: true },
    rerun: { allowed: true },
  },
});

export const FAILED_JOB = job(5, {
  type: "card_lab.combo_make",
  state: "FAILED",
  params: { title: "迷雾", lead: itemId(1), support: itemId(2) },
  inputs: [
    { role: "lead", ref_kind: "ITEM", ref_id: itemId(1) },
    { role: "support", ref_kind: "ITEM", ref_id: itemId(2) },
  ],
  failure: {
    code: "CARD_LAB_COMBO_CLASH",
    title: "两张卡元素相克",
    hint: "换一张不同元素的辅卡再试",
    retryable: true,
  },
  actions: { ...ACTIONS_DONE, retry: { allowed: true } },
});

export const DRAW_ATTEMPTS = page([
  {
    attempt: 1,
    state: "SUCCEEDED",
    started_at: "2026-11-29T02:40:00.100Z",
    finished_at: "2026-11-29T02:40:01.300Z",
    failure: null,
    cost: null,
    topology: {
      nodes: [
        { id: "a", step_index: 2 },
        { id: "b", step_index: 3 },
      ],
      edges: [{ source: "a", target: "b" }],
    },
    steps: [
      {
        name: "start",
        system_title: "开始",
        state: "SUCCEEDED",
        started_at: "2026-11-29T02:40:00.100Z",
        finished_at: "2026-11-29T02:40:00.110Z",
        error: null,
      },
      {
        name: "execute#1",
        system_title: "执行",
        state: "SUCCEEDED",
        started_at: "2026-11-29T02:40:00.120Z",
        finished_at: "2026-11-29T02:40:01.200Z",
        error: null,
      },
      {
        name: "shuffle",
        state: "SUCCEEDED",
        started_at: "2026-11-29T02:40:01.200Z",
        finished_at: "2026-11-29T02:40:01.250Z",
        error: null,
      },
      {
        name: "polish",
        state: "SUCCEEDED",
        started_at: "2026-11-29T02:40:01.250Z",
        finished_at: "2026-11-29T02:40:01.250Z",
        error: null,
      },
      {
        name: "succeed",
        system_title: "登记成功",
        state: "SUCCEEDED",
        started_at: "2026-11-29T02:40:01.250Z",
        finished_at: "2026-11-29T02:40:01.300Z",
        error: null,
      },
    ],
  },
]) satisfies Schemas["JobAttemptPage"];

/** Many root Jobs: enough to scroll the production records' body in the layout checks. */
export const MANY_JOBS = {
  items: Array.from({ length: 50 }, (_, index) =>
    job(100 + index, {
      outputs: { count: 2, first: { ref_kind: "ITEM", ref_id: itemId(100 + index) } },
      type: index === 49 ? "card_lab.combo_make" : "card_lab.card_draw",
    }),
  ),
  total: 120,
  page: 1,
  page_size: 50,
} satisfies Schemas["JobPage"];
