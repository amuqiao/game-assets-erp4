// jobs 的游戏数据（ADR-0043 §8），下线清除里最后一个：本游戏全部 Job 行，以及全部 attempt 对应的 DBOS 工作流记录
// （`deleteWorkflows` 不看状态，所以先确认没有未结束的 Job）。任务文件的对象不在这里删，行删掉后成为孤儿，由
// `jobs.purge_files` 的孤儿扫描回收。
import type { GameData } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import type { EngineCore } from "./core.ts";

const GAME_JOBS = "SELECT id FROM jobs.jobs WHERE game_id = $1";

export class GameJobsUnfinished extends Error {
  constructor(gameId: string, count: number) {
    super(`Game ${gameId} still has ${count} unfinished Job attempts: cancel them before purging its Jobs`);
    this.name = "GameJobsUnfinished";
  }
}

export function jobsGameData(core: () => EngineCore): GameData {
  return {
    owner: "jobs",
    // 最后清除：其他模块的行引用 Job，Job 行不引用它们。
    after: ["albums", "audio", "audit", "games", "images", "items", "play", "schedules", "texts"],

    async inventory(tx, gameId) {
      const client = connOf(tx).client;
      const count = async (table: string, where: string) =>
        Number(
          ((await client.query(`SELECT count(*) AS n FROM ${table} WHERE ${where}`, [gameId])).rows[0] as { n: string })
            .n,
        );
      const rows =
        (await count("jobs.jobs", "game_id = $1")) +
        (await count("jobs.attempts", `job_id IN (${GAME_JOBS})`)) +
        (await count("jobs.job_inputs", `job_id IN (${GAME_JOBS})`)) +
        (await count("jobs.job_outputs", `job_id IN (${GAME_JOBS})`)) +
        (await count("jobs.job_files", `job_id IN (${GAME_JOBS})`));
      const files = (
        await client.query(
          `SELECT count(*)::int AS objects, coalesce(sum(size_bytes), 0)::float8 AS bytes
             FROM jobs.job_files WHERE job_id IN (${GAME_JOBS})`,
          [gameId],
        )
      ).rows[0] as { objects: number; bytes: number };
      return { rows, objects: files.objects, bytes: Number(files.bytes), cost: null };
    },

    async purge(tx, gameId) {
      const engine = core();
      const client = connOf(tx).client;
      const open = (
        await client.query(
          `SELECT count(*)::int AS n FROM jobs.attempts WHERE job_id IN (${GAME_JOBS}) AND state IN ('QUEUED', 'RUNNING')`,
          [gameId],
        )
      ).rows[0] as { n: number };
      if (open.n > 0) throw new GameJobsUnfinished(gameId, open.n);
      const ids = (
        await client.query(`SELECT id FROM jobs.attempts WHERE job_id IN (${GAME_JOBS}) ORDER BY id`, [gameId])
      ).rows.map((r) => (r as { id: string }).id);
      // 先删 DBOS 记录（可重复，缺的不报错），再删行：中断后行还在，重跑仍找得到 id。
      if (ids.length > 0) {
        const dbos = engine.client();
        await dbos.deleteWorkflows(ids);
        const left = await dbos.listWorkflows({ workflowIDs: ids });
        if (left.length > 0)
          throw new Error(`DBOS still holds ${left.length} workflows of game ${gameId} after deleting them`);
      }
      for (const table of ["jobs.job_files", "jobs.job_outputs", "jobs.job_inputs", "jobs.attempts"])
        await client.query(`DELETE FROM ${table} WHERE job_id IN (${GAME_JOBS})`, [gameId]);
      await client.query("DELETE FROM jobs.jobs WHERE game_id = $1", [gameId]);
    },
  };
}
