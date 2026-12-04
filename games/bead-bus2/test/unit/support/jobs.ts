// 测试辅助：经 `runJob` 跑游戏的叶子与编排 Job（与引擎同形：参数解析两次、检查点纯 JSON 等，ADR-0027 §7）。画作与主题
// 的 Job 提交的是平台类型子 Job（`images.generate`、`images.match`、`texts.generate`）：按调用键给结果，由替身回答。
import type { AttributeValues, ChildOutcome, Evidence, InputItem } from "@erp4/sdk";
import { type ChildCall, type RunJobOptions, runProduction, type StubOutcome } from "@erp4/sdk/testing";
import { beadBus2Game } from "../../../module.ts";

type Job = (typeof beadBus2Game.jobs)[number];

export function evidence(id: string, content: Uint8Array): Evidence {
  return { id, media_type: "image/png", content };
}

export const succeeded = (key: string): ChildOutcome => ({
  state: "SUCCEEDED",
  job_id: `job-${key}`,
  result: { evidence_id: `ev-${key}`, model: "fake-flat" },
});

export const failed = (code: string): ChildOutcome => ({ state: "FAILED", job_id: "job-x", code, retryable: true });

/** 测试用主题：手填登记的五个字段。 */
export const SNOWMAN_THEME = {
  title: "雪人",
  subject_zh: "一个雪人",
  subject_en: "a snowman",
  kind: "object",
  category: "festival",
} as const;

export function themeInput(fields: AttributeValues = SNOWMAN_THEME): InputItem {
  return {
    item_id: "theme-item",
    product: "theme",
    attributes: fields,
    content: new TextEncoder().encode(JSON.stringify(fields)),
    media_type: "application/json",
  };
}

/** 参数里的件引用（角色名 = 参数名）由给定的输入件补上，调用方不用写两遍。 */
function withRefs(rawParams: unknown, inputs: RunJobOptions["inputs"]): unknown {
  const refs = Object.fromEntries(Object.entries(inputs ?? {}).map(([role, items]) => [role, items[0]?.item_id]));
  return { ...refs, ...(rawParams as Record<string, unknown>) };
}

export async function runLeaf(job: Job, rawParams: unknown, options: RunJobOptions = {}) {
  if (job.kind !== "PRODUCTION" || job.execution !== "LEAF") throw new Error(`${job.type} is not a leaf production`);
  return (await runProduction(beadBus2Game, job.type, withRefs(rawParams, options.inputs), options)).output;
}

/** 平台子 Job 的结局，按调用键给（或给函数按调用决定）：成功给 `result`，失败给错误码。 */
type Children = Readonly<Record<string, ChildOutcome>> | ((call: ChildCall) => ChildOutcome | Promise<ChildOutcome>);

const platformStub =
  (children: Children) =>
  async (call: ChildCall): Promise<StubOutcome> => {
    const outcome = typeof children === "function" ? await children(call) : children[call.callKey];
    if (outcome === undefined) throw new Error(`no outcome given for child ${call.callKey}`);
    return outcome.state === "SUCCEEDED"
      ? { result: outcome.result }
      : { failed: outcome.code, retryable: outcome.retryable };
  };

export async function runOrchestrated(
  job: Job,
  rawParams: unknown,
  options: Omit<RunJobOptions, "stubs"> & { readonly children?: Children } = {},
) {
  if (job.kind !== "PRODUCTION" || job.execution !== "ORCHESTRATED") throw new Error(`${job.type} is not orchestrated`);
  const { children, ...rest } = options;
  const stub = platformStub(children ?? {});
  const run = await runProduction(beadBus2Game, job.type, withRefs(rawParams, options.inputs), {
    ...rest,
    stubs: { "images.generate": stub, "images.match": stub, "texts.generate": stub },
  });
  return { output: run.output, steps: run.steps, submitted: run.submitted };
}
