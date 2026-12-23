// 测试辅助：经 `runJob` 跑游戏的叶子与编排 Job（与引擎同形：参数解析两次、检查点纯 JSON 等，ADR-0027 §7）。画作的 Job
// 提交的是平台类型子 Job（`images.generate`、`images.match`、`texts.generate`）：按调用键给结果，由替身回答。
import type { ChildOutcome, Evidence } from "@erp4/sdk";
import { type ChildCall, type RunJobOptions, runProduction, type StubOutcome } from "@erp4/sdk/testing";
import { pixelBusGame } from "../../../module.ts";

type Job = (typeof pixelBusGame.jobs)[number];

export function evidence(id: string, content: Uint8Array): Evidence {
  return { id, media_type: "image/png", content };
}

export const succeeded = (key: string): ChildOutcome => ({
  state: "SUCCEEDED",
  job_id: `job-${key}`,
  result: { evidence_id: `ev-${key}`, model: "fake-flat" },
});

export const failed = (code: string): ChildOutcome => ({ state: "FAILED", job_id: "job-x", code, retryable: true });

/** 参数里的件引用（角色名 = 参数名）由给定的输入件补上，调用方不用写两遍。 */
function withRefs(rawParams: unknown, inputs: RunJobOptions["inputs"]): unknown {
  const refs = Object.fromEntries(Object.entries(inputs ?? {}).map(([role, items]) => [role, items[0]?.item_id]));
  return { ...refs, ...(rawParams as Record<string, unknown>) };
}

export async function runLeaf(job: Job, rawParams: unknown, options: RunJobOptions = {}) {
  if (job.kind !== "PRODUCTION" || job.execution !== "LEAF") throw new Error(`${job.type} is not a leaf production`);
  return (await runProduction(pixelBusGame, job.type, withRefs(rawParams, options.inputs), options)).output;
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

/**
 * 本机图文匹配 `images.match` 的假实现（可读性评审）：真题材（第一条标签）概率 0.5，其余平分剩下的 0.5，即「认得出」。
 * 用例按调用键给了结局时用给的。
 */
const fakeMatch =
  (children: Children) =>
  async (call: ChildCall): Promise<StubOutcome> => {
    const given = typeof children === "function" ? undefined : children[call.callKey];
    if (given !== undefined || typeof children === "function") return platformStub(children)(call);
    const { labels } = call.params as { labels: string[] };
    const rest = 0.5 / (labels.length - 1);
    return { result: { model: "fake-clip", probabilities: labels.map((_, i) => (i === 0 ? 0.5 : rest)) } };
  };

/** 编排 Job 的结局：失败时也带着已提交的子 Job（只想验证请求参数的用例，让图片子 Job 失败即可，不必跑还原与评估）。 */
export async function settleOrchestrated(
  job: Job,
  rawParams: unknown,
  options: Omit<RunJobOptions, "stubs" | "observe"> & { readonly children?: Children } = {},
) {
  const submitted: ChildCall[] = [];
  try {
    const run = await runOrchestrated(job, rawParams, {
      ...options,
      observe: { submitted: (call) => submitted.push(call) },
    });
    return { submitted, output: run.output, error: undefined };
  } catch (error) {
    return { submitted, output: undefined, error };
  }
}

export async function runOrchestrated(
  job: Job,
  rawParams: unknown,
  options: Omit<RunJobOptions, "stubs"> & { readonly children?: Children } = {},
) {
  if (job.kind !== "PRODUCTION" || job.execution !== "ORCHESTRATED") throw new Error(`${job.type} is not orchestrated`);
  const { children, ...rest } = options;
  const stub = platformStub(children ?? {});
  const run = await runProduction(pixelBusGame, job.type, withRefs(rawParams, options.inputs), {
    ...rest,
    stubs: { "images.generate": stub, "images.match": fakeMatch(children ?? {}), "texts.generate": stub },
  });
  return { output: run.output, steps: run.steps, submitted: run.submitted };
}
