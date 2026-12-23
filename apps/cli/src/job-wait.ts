// `erp4 job wait <游戏> <job_id>`（ADR-0038 §3）：轮询 J4 的 state 到终态。
// 终态集合与引擎的 TERMINAL_STATES 同值；CLI 只依赖合同类型（依赖规则 cli-only-contract），用 `satisfies` 让合同
// 的 JobState 改名时这里编译失败，而不是悄悄漏掉一个终态。
import type { components } from "@erp4/api-types";
import { apiUrl, type Call, type Command, flag, type Io, text, UsageError } from "./cli-types.ts";
import { deadline, timeoutSeconds } from "./deadline.ts";
import { CliFailure } from "./errors.ts";
import { request } from "./http.ts";

type Job = components["schemas"]["Job"];
type JobState = Job["state"];

const TERMINAL_STATES = ["SUCCEEDED", "FAILED", "CANCELED"] as const satisfies readonly JobState[];

const POLL_INTERVAL_MS = 1000;
const DEFAULT_TIMEOUT_SECONDS = 600;

const isTerminal = (state: JobState) => (TERMINAL_STATES as readonly JobState[]).includes(state);

export function parseTimeout(value: string | undefined): number {
  return timeoutSeconds(value, DEFAULT_TIMEOUT_SECONDS);
}

function durationSeconds(job: Job): string {
  const start = Date.parse(job.started_at ?? job.created_at);
  const end = Date.parse(job.finished_at ?? job.created_at);
  return ((end - start) / 1000).toFixed(1);
}

/** 人读摘要：状态、耗时、产出与失败原因。 */
export function summarize(job: Job): string[] {
  const lines = [`Job ${job.id}（${job.type}）：${job.state}`, `耗时 ${durationSeconds(job)} 秒`];
  const targets = job.basis?.output_types;
  if (targets?.length) lines.push(`目标产品 ${targets.join("、")}`);
  if (job.target) lines.push(`操作对象 ${job.target.kind} ${job.target.id} · ${job.target.action}`);
  const { count, first } = job.outputs;
  if (job.state === "SUCCEEDED" && job.target?.kind === "ALBUM" && job.target.action === "export") {
    const result = job.result;
    if (typeof result !== "object" || result === null || !("files" in result) || !Array.isArray(result.files))
      throw new Error("Export result is missing the files shell");
    if (
      !("album_revision" in result) ||
      !Number.isInteger(result.album_revision) ||
      !("format" in result) ||
      typeof result.format !== "string"
    )
      throw new Error("Export result is missing its revision or format");
    lines.push(`册版本 ${result.album_revision} · ${result.format}`, `导出 ${result.files.length} 个文件`);
    for (const file of result.files) {
      if (typeof file !== "object" || file === null || typeof file.name !== "string")
        throw new Error("Export result contains an invalid file");
      lines.push(`文件：${file.name}`);
    }
  } else {
    lines.push(
      count === 0 || first === null ? "产出 0 个" : `产出 ${count} 个（首个 ${first.ref_kind} ${first.ref_id}）`,
    );
  }
  if (job.failure !== null) {
    lines.push(`失败原因：${job.failure.code} ${job.failure.title}`);
    if (job.failure.detail) lines.push(job.failure.detail);
    if (job.failure.hint) lines.push(`提示：${job.failure.hint}`);
  }
  return lines;
}

/** 等待期限同时限制每次 GET、完整读体及两次轮询之间的间隔。 */
export async function waitTerminal(
  io: Io,
  url: string,
  seconds: number,
  requestId = crypto.randomUUID(),
): Promise<Job> {
  const expires = io.now() + seconds * 1000;
  const scope = deadline(seconds);
  const jobId = decodeURIComponent(new URL(url).pathname.split("/").at(-1) ?? "");
  let last: Job | undefined;
  const timedOut = () =>
    new CliFailure(
      `等待超时（${seconds} 秒）：Job ${jobId} ${last === undefined ? "状态未知" : `仍是 ${last.state}`}`,
      {
        code: "JOB_WAIT_TIMEOUT",
        title: "等待超时，任务结果未知",
        request_id: requestId,
        retryable: true,
        issues: [],
        next_action: "resume_wait",
        job_id: jobId,
        outcome: "unknown",
      },
    );
  try {
    for (;;) {
      if (scope.signal.aborted || io.now() >= expires) throw timedOut();
      last = (await request("GET", url, { signal: scope.signal, headers: { "X-Request-Id": requestId } })) as Job;
      if (scope.signal.aborted || io.now() >= expires) throw timedOut();
      if (isTerminal(last.state)) return last;
      await io.sleep(Math.min(POLL_INTERVAL_MS, expires - io.now()));
    }
  } catch (error) {
    if (scope.signal.aborted) throw timedOut();
    if (error instanceof CliFailure) throw new CliFailure(error.message, { ...error.problem, job_id: jobId });
    throw error;
  } finally {
    scope.dispose();
  }
}

export const jobWaitCommand: Command = {
  name: "job wait",
  usage: "job wait <游戏> <job_id> [--timeout 秒] [--json]",
  summary: "等 Job 到终态；总期限默认 600 秒，含请求和读体；失败退出 1，--json 输出结构化错误",
  options: { timeout: { type: "string" }, json: { type: "boolean" } },
  async run(call: Call) {
    const [game, jobId, ...extra] = call.positionals;
    if (game === undefined || jobId === undefined || extra.length > 0)
      throw new UsageError("用法：erp4 job wait <游戏> <job_id> [--timeout 秒] [--json]");
    const seconds = parseTimeout(text(call, "timeout"));
    const json = flag(call, "json");
    const { io } = call;
    const url = `${apiUrl(io.env)}/api/games/${encodeURIComponent(game)}/jobs/${encodeURIComponent(jobId)}`;
    const requestId = crypto.randomUUID();
    const job = await waitTerminal(io, url, seconds, requestId);

    if (job.state !== "SUCCEEDED")
      throw new CliFailure(summarize(job).join("\n"), {
        code: job.failure?.code ?? (job.state === "CANCELED" ? "JOB_CANCELED" : "JOB_FAILED"),
        title: job.failure?.title ?? (job.state === "CANCELED" ? "任务已取消" : "任务失败"),
        request_id: requestId,
        retryable: false,
        issues: [],
        next_action: "inspect_failure",
        job_id: job.id,
        state: job.state,
        job,
      });
    io.out(json ? JSON.stringify(job) : summarize(job).join("\n"));
    return 0;
  },
};
