// 同一 DBOS 数据库先受理，再换宿主。只改一个游戏的代码版本，参数和任务声明保持不变。
import { exampleGame } from "@erp4/game-example/module";
import { pixelBusGame } from "@erp4/game-pixel-bus/module";
import { audioActivation } from "@erp4/sdk";
import { expect, test } from "vitest";
import { call, enableFakeAudio, openAlbumsHarness, settled } from "./albums-harness.ts";
import { testGameVersion } from "./game-version.ts";

const games = [exampleGame, pixelBusGame];
const notes = { type: "example.notes_make", params: { title: "重启验收", lines: 1 } };
const game = exampleGame.id;
const audioGame = pixelBusGame.id;

test("restarting with changed game code rejects stale work and drains independent composite roots", async () => {
  const before = await openAlbumsHarness({
    games,
    client: true,
    gameVersion: (id) => (id === game ? "older-package" : testGameVersion(id)),
  });
  let stale: string;
  let roots: string[];
  let admitted = false;
  try {
    const submitted = await call(before, "POST", "/jobs", { game, body: notes });
    expect(submitted.status).toBe(202);
    stale = submitted.body.id;
    await enableFakeAudio(before, audioGame);
    const design = pixelBusGame.audio_design;
    const contract = pixelBusGame.asset_contracts?.[0];
    if (!design || !contract) throw Error("Missing audio contract");
    const activation = audioActivation(design, contract);
    const submit = (i: number) =>
      call(before, "POST", "/jobs", {
        game: audioGame,
        idempotencyKey: "batch-recovery-" + i,
        body: {
          type: "pixel_bus.audio_generate_batch",
          params: {
            activation,
            direction_id: "toy" + i,
            style: "清脆",
            rounds: 1,
            entries: [{ key: "sfx.board", brief: "落座", duration_ms: 500 }],
          },
        },
      });
    const requests = await Promise.all(Array.from({ length: 6 }, (_, i) => submit(i)));
    for (const response of requests) expect(response.status, JSON.stringify(response.body)).toBe(202);
    roots = requests.map((r) => r.body.id);
    expect(new Set(roots).size).toBe(roots.length);
    const replay = await submit(0);
    expect(replay.body.id).toBe(roots[0]);
    admitted = true;
  } finally {
    await before.close({ keepDatabase: admitted });
  }
  const after = await openAlbumsHarness({ games, worker: true, testDb: before.testDb, bucket: before.bucket });
  try {
    const failed = await settled(after, stale, game);
    expect(failed.failure).toMatchObject({ code: "JOB_BASIS_CHANGED", retryable: false });
    expect(failed.actions.retry).toMatchObject({ allowed: false, reason_code: "JOB_RETRY_BASIS_CHANGED" });
    const retry = await call(after, "POST", `/jobs/${stale}:retry`, { game, body: {} });
    expect(retry.status).toBe(409);
    expect(retry.body.code).toBe("JOB_RETRY_BASIS_CHANGED");
    const fresh = await call(after, "POST", "/jobs", { game, body: notes });
    expect(fresh.status).toBe(202);
    const done = await settled(after, fresh.body.id, game);
    expect(done).toMatchObject({ state: "SUCCEEDED", child_count: 2 });
    const jobs = await Promise.all(roots.map((id) => settled(after, id, audioGame)));
    for (const job of jobs)
      expect(job, JSON.stringify(job.failure)).toMatchObject({ state: "SUCCEEDED", child_count: 1 });
    const items = jobs.map((job) => job.result.entries[0].item_id);
    expect(new Set(items).size).toBe(roots.length);
    const calls = await after.sql.query("SELECT root_job_id FROM audio.calls");
    expect(calls.rows.map((row) => row.root_job_id).sort()).toEqual([...roots].sort());
    for (const id of items) {
      const read = await call(after, "GET", "/items/" + id, { game: audioGame });
      expect(read.body.attributes).toMatchObject({ target_slot: "sfx.board", model: "fake-audio", canonical: true });
    }
  } finally {
    await after.close();
  }
});
