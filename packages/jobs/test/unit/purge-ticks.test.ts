// 引擎心跳记录的清理（ADR-0014 §7）：只取已结束的 `erp4.engine_tick`、结束早于 30 天前、不读输入输出，分批取出再删除；
// 取到不足一批就停。DBOS 客户端是端口，这里用假实现。
import { expect, test } from "vitest";
import {
  purgeTicks,
  TICK_PURGE_BATCH,
  TICK_RETENTION_MS,
  type TickPurgeClient,
} from "../../src/application/purge-ticks.ts";
import { TICK_WORKFLOW } from "../../src/infrastructure/dbos.ts";
import { PURGE_TICKS_JOB_TYPE, PURGE_TICKS_SCHEDULE, purgeTicksJob } from "../../src/module.ts";

const NOW = new Date("2026-12-23T12:00:00Z");

function fakeClient(batches: number[]) {
  const listed: Parameters<TickPurgeClient["listWorkflows"]>[0][] = [];
  const deleted: string[][] = [];
  let id = 0;
  const client: TickPurgeClient = {
    listWorkflows: async (input) => {
      listed.push(input);
      return Array.from({ length: batches.shift() ?? 0 }, () => ({ workflowID: `tick-${id++}` }));
    },
    deleteWorkflows: async (ids) => void deleted.push(ids),
  };
  return { client, listed, deleted };
}

test("lists finished ticks only, completed before now - 30 days, without payloads", async () => {
  const f = fakeClient([0]);
  expect(await purgeTicks(f.client, NOW)).toEqual({ deleted: 0 });
  expect(f.listed).toEqual([
    {
      workflowName: TICK_WORKFLOW,
      status: ["SUCCESS", "ERROR"],
      completedBefore: new Date(NOW.getTime() - TICK_RETENTION_MS).toISOString(),
      limit: TICK_PURGE_BATCH,
      loadInput: false,
      loadOutput: false,
    },
  ]);
  expect(f.deleted).toEqual([]);
  expect(f.listed[0]?.completedBefore).toBe("2026-11-23T12:00:00.000Z");
});

test("deletes each listed batch and goes on until a short batch", async () => {
  const f = fakeClient([TICK_PURGE_BATCH, TICK_PURGE_BATCH, 3]);
  expect(await purgeTicks(f.client, NOW)).toEqual({ deleted: 2 * TICK_PURGE_BATCH + 3 });
  expect(f.listed).toHaveLength(3);
  expect(f.deleted.map((ids) => ids.length)).toEqual([TICK_PURGE_BATCH, TICK_PURGE_BATCH, 3]);
  expect(new Set(f.deleted.flat()).size).toBe(2 * TICK_PURGE_BATCH + 3);
});

test("a failing delete stops the run without swallowing the error", async () => {
  const f = fakeClient([TICK_PURGE_BATCH]);
  f.client.deleteWorkflows = async () => {
    throw new Error("system database down");
  };
  await expect(purgeTicks(f.client, NOW)).rejects.toThrow("system database down");
});

test("the internal Job runs the engine's use case and the schedule is daily and platform-wide", async () => {
  const job = purgeTicksJob({ purgeTicks: async () => ({ deleted: 4 }) });
  expect(job).toMatchObject({ type: PURGE_TICKS_JOB_TYPE, visibility: "INTERNAL", execution: "LEAF" });
  expect(await (job.execute as () => Promise<unknown>)()).toEqual({ deleted: 4 });
  expect(PURGE_TICKS_SCHEDULE).toMatchObject({ scope: "PLATFORM", job: { type: PURGE_TICKS_JOB_TYPE, params: {} } });
  expect(PURGE_TICKS_SCHEDULE.cron.split(" ")[2]).toBe("*");
  expect(PURGE_TICKS_SCHEDULE.cron.split(" ")[1]).not.toBe("*");
});
