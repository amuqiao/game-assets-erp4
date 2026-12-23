// 清理引擎心跳的 DBOS 工作流记录（ADR-0014 §7，用户 2026-12-23「引擎心跳只保留 30 天，其他先不动」）：每分钟一次的
// `erp4.engine_tick` 在 DBOS 里各留一条记录。只取已结束（SUCCESS / ERROR）且结束早于保留期的，不读输入输出，分批取出后
// 经 `deleteWorkflows` 删除（DBOS 在一个事务里删状态、输入、输出与步骤记录）。Job 的工作流记录不动。
import { TICK_WORKFLOW } from "../infrastructure/dbos.ts";

/** DBOS 客户端中本用例用到的部分（端口；单测用假实现，生产传 `DBOSClient`）。 */
export interface TickPurgeClient {
  listWorkflows(input: {
    readonly workflowName: string;
    readonly status: ("SUCCESS" | "ERROR")[];
    readonly completedBefore: string;
    readonly limit: number;
    readonly loadInput: false;
    readonly loadOutput: false;
  }): Promise<readonly { readonly workflowID: string }[]>;
  deleteWorkflows(workflowIDs: string[]): Promise<void>;
}

export const TICK_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
/** 每次列出并删除的记录数。 */
export const TICK_PURGE_BATCH = 500;

export async function purgeTicks(client: TickPurgeClient, now: Date): Promise<{ readonly deleted: number }> {
  const completedBefore = new Date(now.getTime() - TICK_RETENTION_MS).toISOString();
  let deleted = 0;
  for (;;) {
    const batch = await client.listWorkflows({
      workflowName: TICK_WORKFLOW,
      status: ["SUCCESS", "ERROR"],
      completedBefore,
      limit: TICK_PURGE_BATCH,
      loadInput: false,
      loadOutput: false,
    });
    if (batch.length > 0) await client.deleteWorkflows(batch.map((w) => w.workflowID));
    deleted += batch.length;
    if (batch.length < TICK_PURGE_BATCH) return { deleted };
  }
}
