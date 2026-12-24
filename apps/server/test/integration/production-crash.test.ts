// 在独立测试库中让产件事务等待写锁，在成品已登记后杀掉独立 Worker。新进程必须只落一次件，且不得重复购买。
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { JobView } from "@erp4/jobs";
import { blobKey, runInContext } from "@erp4/platform";
import { testServices } from "@erp4/testkit";
import { waitUntil } from "@erp4/testkit/jobs";
import pg from "pg";
import { afterEach, beforeEach, expect, test } from "vitest";
import { GAMES } from "../../host/index.ts";
import { type AlbumsHarness, enableFakeAudio, openAlbumsHarness } from "./albums-harness.ts";

const ENTRY = fileURLToPath(new URL("./host-worker-process.ts", import.meta.url));
let h: AlbumsHarness;

beforeEach(async () => {
  h = await openAlbumsHarness({ games: GAMES, client: true });
});
afterEach(async () => {
  await h?.close();
});

function startWorker(): Promise<{ crash(): Promise<void>; stop(): Promise<void> }> {
  const { testDb, bucket } = h;
  const s3 = { ...testServices().s3, forcePathStyle: true, bucket };
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [ENTRY, testDb.url, JSON.stringify(s3)], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    const exited = new Promise<void>((done) => child.once("exit", () => done()));
    const timer = setTimeout(() => reject(new Error("host worker did not get ready")), 60_000);
    child.once("error", reject);
    child.stdout?.on("data", (chunk: Buffer) => {
      if (!chunk.toString().includes("READY")) return;
      clearTimeout(timer);
      const kill = async (signal: NodeJS.Signals) => {
        if (child.exitCode === null && child.signalCode === null) child.kill(signal);
        await exited;
      };
      resolve({ crash: () => kill("SIGKILL"), stop: () => kill("SIGTERM") });
    });
  });
}

test.each([
  { game: "example", product: "note", type: "example.notes_write", params: { title: "崩", lines: 2 }, files: 1 },
  {
    game: "pixel-bus",
    product: "audio",
    type: "pixel_bus.audio_generate",
    params: { name: "测试", description: "落座", type: "SFX", prompt: "soft click", duration_ms: 500 },
    files: 2,
  },
])(
  "$type recovers after storage with one item, no orphan files and no duplicate purchase",
  async ({ game, product, type, params, files }) => {
    const { testDb, host, database, storage } = h;
    const rows = async <T>(text: string, values: unknown[] = []) =>
      (await database.pool.query(text, values)).rows as T[];
    const readJob = async (id: string) => (await database.transaction((tx) => host.engine.readJob(tx, id))) as JobView;
    if (product === "audio") await enableFakeAudio(h, game);
    const holder = new pg.Client({ connectionString: testDb.url });
    // 在事务外读锁状态，保证每次轮询能拿到新快照。
    const monitor = new pg.Client({ connectionString: testDb.url });
    await Promise.all([holder.connect(), monitor.connect()]);
    const blocker = (await holder.query("SELECT pg_backend_pid() AS id")).rows[0].id;
    const waiting = async () =>
      (
        await monitor.query(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND $1 = ANY(pg_blocking_pids(pid))",
          [blocker],
        )
      ).rows[0].n as number;
    try {
      await holder.query("BEGIN");
      // 无档位产品不一定读取档位行。允许读件，只让本库中的写入在提交阶段等待。
      await holder.query("LOCK TABLE items.items IN SHARE MODE");
      const first = await startWorker();
      try {
        const { job } = await runInContext({ request_id: "crash", source: "CLI", game_id: game }, () =>
          database.transaction((tx) =>
            host.engine.admit(tx, {
              game_id: game,
              type,
              params,
              source: "CLI",
              request_id: "crash",
            }),
          ),
        );
        // 文件已写入，产件事务在等待写锁。
        await waitUntil(
          async () => {
            if ((await waiting()) === 1) return true;
            const current = await readJob(job.id);
            if (["SUCCEEDED", "CANCELED", "FAILED"].includes(current.state))
              throw Error("Unexpected job outcome before crash: " + JSON.stringify([current.state, current.failure]));
            return false;
          },
          30_000,
          "success transaction blocked",
        );
        const ledger = await rows<{ sha256: string; unreferenced_since: Date | null }>(
          "SELECT sha256, unreferenced_since FROM items.blobs",
        );

        expect(ledger).toHaveLength(files);
        const hashes = ledger.map((f) => f.sha256).sort();
        for (const file of ledger) {
          expect(file.unreferenced_since).not.toBeNull();
          expect(await storage.readBytes(blobKey(file.sha256))).not.toBeNull();
        }
        const purchases = () => rows("SELECT job_id,seq,sha256 FROM audio.calls WHERE root_job_id=$1", [job.id]);
        const bought = await purchases();
        expect(bought).toHaveLength(product === "audio" ? 1 : 0);
        await first.crash();
        // 断开这个测试库里仍在等锁的旧进程连接。
        await monitor.query(
          "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND $1 = ANY(pg_blocking_pids(pid))",
          [blocker],
        );
        await waitUntil(async () => (await waiting()) === 0, 30_000, "the dead worker's transaction is gone");
        expect((await readJob(job.id)).state).toBe("RUNNING");

        const second = await startWorker();
        try {
          await waitUntil(async () => (await waiting()) === 1, 30_000, "the recovered success transaction blocked");
          await holder.query("COMMIT");
          await waitUntil(async () => (await readJob(job.id)).state === "SUCCEEDED", 30_000, "recovered Job succeeded");
        } finally {
          await second.stop();
        }
        const view = await readJob(job.id);
        expect(view).toMatchObject({ attempt: 1, outputs: { count: 1 } });
        const items = await rows<{ id: string; content_sha256: string; report_sha256: string | null }>(
          "SELECT id, content_sha256,report_sha256 FROM items.items WHERE producer_job_id = $1",
          [job.id],
        );
        expect(items).toHaveLength(1);

        expect([items[0]?.content_sha256, items[0]?.report_sha256].filter(Boolean).sort()).toEqual(hashes);
        expect(await rows("SELECT sha256, unreferenced_since FROM items.blobs ORDER BY sha256")).toEqual(
          hashes.map((sha256) => ({ sha256, unreferenced_since: null })),
        );
        expect(await purchases()).toEqual(bought);
      } finally {
        await first.crash();
      }
    } finally {
      await Promise.all([holder.end(), monitor.end()]);
    }
  },
);
