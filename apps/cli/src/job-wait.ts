// `erp4 job wait <游戏> <job_id>`（ADR-0038 §3）：轮询 J4 的 state 到终态。
// 终态集合与引擎的 TERMINAL_STATES 同值；CLI 只依赖合同类型（依赖规则 cli-only-contract），用 `satisfies` 让合同
// 的 JobState 改名时这里编译失败，而不是悄悄漏掉一个终态。
import type { components } from "@erp4/api-types";
import { apiUrl, type Call, type Command, flag, type Io, text, UsageError } from "./cli-types.ts";
import { request } from "./http.ts";

type Job = components["schemas"]["Job"];
type JobState = Job["state"];

const TERMINAL_STATES = ["SUCCEEDED", "FAILED", "CANCELED"] as const satisfies readonly JobState[];

const POLL_INTERVAL_MS = 1000;
const DEFAULT_TIMEOUT_SECONDS = 600;

const isTerminal = (state: JobState) => (TERMINAL_STATES as readonly JobState[]).includes(state);

export function parseTimeout(value: string | undefined): number {
  if (value === undefined) return DEFAULT_TIMEOUT_SECONDS;
  const seconds = Number(value);
  if (value.trim() === "" || !Number.isFinite(seconds) || seconds <= 0)
    throw new UsageError(`--timeout 须是正数（秒），收到「${value}」`);
  return seconds;
}

function durationSeconds(job: Job): string {
  const start = Date.parse(job.started_at ?? job.created_at);
  const end = Date.parse(job.finished_at ?? job.created_at);
  return ((end - start) / 1000).toFixed(1);
}

/** 人读摘要：状态、耗时、产出与失败原因。 */
export function summarize(job: Job): string[] {
  const lines = [`Job ${job.id}（${job.type}）：${job.state}`, `耗时 ${durationSeconds(job)} 秒`];
  const { count, first } = job.outputs;
  lines.push(
    count === 0 || first === null ? "产出 0 个" : `产出 ${count} 个（首个 ${first.ref_kind} ${first.ref_id}）`,
  );
  if (job.failure !== null) {
    lines.push(`失败原因：${job.failure.code} ${job.failure.title}`);
    if (job.failure.detail) lines.push(job.failure.detail);
    if (job.failure.hint) lines.push(`提示：${job.failure.hint}`);
  }
  return lines;
}

/**
 * 轮询 J4 到终态并返回终态的 Job；请求失败（problem 已写标准错误）或超时（写一行到标准错误）返回 `undefined`。
 */
export async function waitTerminal(io: Io, url: string, seconds: number): Promise<Job | undefined> {
  const deadline = io.now() + seconds * 1000;
  for (;;) {
    const job = (await request(io, "GET", url)) as Job | undefined;
    if (job === undefined || isTerminal(job.state)) return job;
    if (io.now() >= deadline) {
      io.err(`等待超时（${seconds} 秒）：Job ${job.id} 仍是 ${job.state}`);
      return undefined;
    }
    await io.sleep(POLL_INTERVAL_MS);
  }
}

export const jobWaitCommand: Command = {
  name: "job wait",
  usage: "job wait <游戏> <job_id> [--timeout 秒] [--json]",
  summary: "等 Job 到终态；成功退出 0，失败、取消与超时（默认 600 秒）退出 1",
  options: { timeout: { type: "string" }, json: { type: "boolean" } },
  async run(call: Call) {
    const [game, jobId, ...extra] = call.positionals;
    if (game === undefined || jobId === undefined || extra.length > 0)
      throw new UsageError("用法：erp4 job wait <游戏> <job_id> [--timeout 秒] [--json]");
    const seconds = parseTimeout(text(call, "timeout"));
    const json = flag(call, "json");
    const { io } = call;
    const url = `${apiUrl(io.env)}/api/games/${encodeURIComponent(game)}/jobs/${encodeURIComponent(jobId)}`;
    const job = await waitTerminal(io, url, seconds);
    if (job === undefined) return 1;
    const succeeded = job.state === "SUCCEEDED";
    // 成功时结果写标准输出；失败与取消时同一份内容写标准错误，退出码 1。
    const write = succeeded ? io.out : io.err;
    write(json ? JSON.stringify(job) : summarize(job).join("\n"));
    return succeeded ? 0 : 1;
  },
};
