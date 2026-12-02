// `erp4 status [--since ISO] [--json]`（ADR-0038 §2.1、§3）：就绪口径的唯一实现。
// `run.sh up` 的轮询与 `run.sh status` 都调用它，shell 里不再解析一遍。
import type { components } from "@erp4/api-types";
import { apiUrl, type Call, type Command, Failure, flag, text, UsageError } from "./cli-types.ts";
import { call as httpCall } from "./http.ts";

type SystemStatus = components["schemas"]["SystemStatus"];

/** 未就绪项：`process` 是该项对应的 PM2 进程名（不带 erp4- 前缀），`run.sh` 超时时据此打印日志。 */
export interface Problem {
  readonly item: "api" | "database" | "object_storage" | "worker" | "play_gateway";
  readonly process: "api" | "worker";
  readonly message: string;
}

export interface Report {
  readonly ready: boolean;
  readonly problems: readonly Problem[];
  readonly status: SystemStatus | null;
}

/** 判定就绪：三项 UP、局域网试玩网关不是 DOWN，且（给了 since 时）worker 心跳不早于它。 */
export function evaluate(status: SystemStatus, since: Date | undefined): Report {
  const problems: Problem[] = [];
  if (status.database.status !== "UP")
    problems.push({ item: "database", process: "api", message: `数据库 ${status.database.status}` });
  if (status.object_storage.status !== "UP")
    problems.push({ item: "object_storage", process: "api", message: `对象存储 ${status.object_storage.status}` });
  if (status.worker.status !== "UP")
    problems.push({ item: "worker", process: "worker", message: `worker ${status.worker.status}` });
  else if (since !== undefined) {
    const beat = status.worker.last_heartbeat_at;
    if (beat === null || Date.parse(beat) < since.getTime())
      problems.push({
        item: "worker",
        process: "worker",
        message: `worker 的最近心跳（${beat ?? "无"}）早于本次启动（${since.toISOString()}）`,
      });
  }
  if (status.play_gateway.status === "DOWN")
    problems.push({ item: "play_gateway", process: "api", message: "局域网试玩网关 DOWN" });
  return { ready: problems.length === 0, problems, status };
}

function notResponding(reason: string): Report {
  return { ready: false, problems: [{ item: "api", process: "api", message: `api 未响应：${reason}` }], status: null };
}

function describe(report: Report): string[] {
  const { status } = report;
  const lines: string[] = [];
  if (status !== null) {
    lines.push(
      `数据库          ${status.database.status}（迁移 ${status.database.migration_version ?? "无"}）`,
      `对象存储        ${status.object_storage.status}`,
      `worker          ${status.worker.status}（最近心跳 ${status.worker.last_heartbeat_at ?? "无"}）`,
      `局域网试玩网关  ${status.play_gateway.status}${status.play_gateway.address === null ? "" : `（${status.play_gateway.address}）`}`,
    );
  }
  lines.push(report.ready ? "就绪：是" : "就绪：否");
  for (const problem of report.problems) lines.push(`  未就绪：${problem.message}`);
  return lines;
}

export const statusCommand: Command = {
  name: "status",
  usage: "status [--since <ISO 时间>] [--json]",
  summary: "读 Y1 逐项打印就绪；全部就绪退出 0，否则（含 api 未响应）退出 1",
  details: [
    "--since  worker 最近心跳须不早于该时间（run.sh up 传入本次启动时间，避免重载前的旧心跳被当成就绪）",
    "--json   标准输出写 {ready, problems[{item, process, message}], status}，就绪与否都写，退出码照旧",
  ],
  options: { since: { type: "string" }, json: { type: "boolean" } },
  async run(call: Call) {
    if (call.positionals.length > 0) throw new UsageError("用法：erp4 status [--since <ISO 时间>] [--json]");
    const sinceText = text(call, "since");
    const since = sinceText === undefined ? undefined : new Date(sinceText);
    if (since !== undefined && Number.isNaN(since.getTime()))
      throw new UsageError(`--since 须是 ISO 时间，收到「${sinceText}」`);
    const url = `${apiUrl(call.io.env)}/api/system-status`;
    let report: Report;
    try {
      const answer = await httpCall("GET", url);
      report = answer.ok ? evaluate(answer.body as SystemStatus, since) : notResponding(`HTTP ${answer.status}`);
    } catch (error) {
      // 连接被拒、响应不是 JSON：都是「api 未响应」，不是用法错误，也不打印堆栈。
      if (!(error instanceof Failure)) throw error;
      report = notResponding(error.message);
    }
    if (flag(call, "json")) call.io.out(JSON.stringify(report));
    else for (const line of describe(report)) call.io.out(line);
    return report.ready ? 0 : 1;
  },
};
