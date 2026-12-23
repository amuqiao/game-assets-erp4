// 游戏下线（ADR-0043 §8）：计划只列代码里已不声明的游戏，摘要不含计数，确认的各种拒绝，执行按 `after` 顺序逐模块清除、
// 先取消未结束的 Job、残留检查失败即失败，成功事务删登记并写平台审计。登记、模块与 Job 引擎用内存替身。
import type { GameData, GameDataRegistry, Tx } from "@erp4/platform";
import { runInContext } from "@erp4/platform";
import { describe, expect, test } from "vitest";
import type { GameRegistrations, GameRow, ResidueScan } from "../../application/game-ports.ts";
import {
  commitRetire,
  executeRetire,
  listRetirements,
  type RetireDeps,
  retirementDigest,
  submitRetire,
} from "../../application/retirement.ts";

const tx = {} as Tx;
const row = (id: string, seen = "2026-12-20T00:00:00Z"): GameRow => ({
  id,
  title: `游戏 ${id}`,
  first_seen_at: new Date("2026-12-01T00:00:00Z"),
  last_seen_at: new Date(seen),
});
const PAGE = { page: 1, page_size: 50 } as never;

function module(owner: string, after: string[], log: string[], counts: { rows: number }): GameData {
  return {
    owner,
    after,
    inventory: async () => ({ rows: counts.rows, objects: 0, bytes: 0, cost: null }),
    purge: async (_tx, gameId) => void log.push(`purge ${owner} ${gameId}`),
  };
}

function harness(
  options: { rows?: GameRow[]; live?: string[]; residue?: { table: string; rows: number }[]; running?: number } = {},
) {
  const log: string[] = [];
  const counts = { rows: 5 };
  const stored = new Map((options.rows ?? [row("old")]).map((r) => [r.id, r]));
  const owners = [module("items", ["jobs"], log, counts), module("jobs", [], log, counts)];
  const ordered = [owners[1] as GameData, owners[0] as GameData];
  const audits: unknown[] = [];
  const cancelled: string[] = [];
  let open = [{ id: "j1" }];
  const deps = {
    registry: { game: (id: string) => ((options.live ?? ["live"]).includes(id) ? ({ id } as never) : undefined) },
    database: { transaction: <T>(work: (t: Tx) => Promise<T>) => work(tx) },
    games: {
      list: async () => [...stored.values()],
      find: async (_t: Tx, id: string) => stored.get(id) ?? null,
      remove: async (_t: Tx, id: string) => void stored.delete(id),
    } as unknown as GameRegistrations,
    gameData: { ordered: () => ordered } as unknown as GameDataRegistry,
    residue: {
      rows: async () => options.residue ?? [],
      objects: async () => [],
      sweep: async (prefix: string) => {
        log.push(`sweep ${prefix}`);
        return 0;
      },
    } as ResidueScan,
    jobs: {
      listJobs: async (_t: Tx, filter: { states?: string[]; types?: string[] }) =>
        filter.types !== undefined
          ? { items: [], total: options.running ?? 0 }
          : { items: filter.states !== undefined ? open : [], total: open.length },
      cancel: async (id: string) => {
        cancelled.push(id);
        open = [];
        log.push(`cancel ${id}`);
      },
      admit: async (t: Tx, input: { precheck: (t: Tx) => Promise<void>; params: unknown }) => {
        await input.precheck(t);
        return { replayed: false, job: { id: "retire-job" } };
      },
      readJob: async () => ({
        id: "retire-job",
        type: "games.retire",
        state: "QUEUED",
        inputs: [],
        outputs: { count: 0, first: null },
        cost: null,
        created_at: new Date(0),
        started_at: null,
        finished_at: null,
      }),
    },
    audit: { record: async (_t: Tx, entry: unknown) => void audits.push(entry) },
    sleep: async () => {},
    poll_ms: 1,
    wait_ms: 1000,
  } as unknown as RetireDeps;
  return { deps, log, counts, stored, audits, cancelled };
}

const asRequest = <T>(work: () => T) => runInContext({ request_id: "r1", source: "CLI" }, work);

describe("listRetirements", () => {
  test("lists only registered games the code no longer declares, with each module's counts in purge order", async () => {
    const h = harness({ rows: [row("old"), row("live")] });
    const page = await listRetirements(tx, h.deps, PAGE);
    expect(page.items.map((g) => g.game_id)).toEqual(["old"]);
    expect(page.items[0]?.modules.map((m) => [m.module, m.rows])).toEqual([
      ["jobs", 5],
      ["items", 5],
    ]);
  });

  test("the digest is stable when counts change and changes with the last-seen time or the module list", async () => {
    const h = harness();
    const before = (await listRetirements(tx, h.deps, PAGE)).items[0]?.plan_digest;
    h.counts.rows = 9;
    expect((await listRetirements(tx, h.deps, PAGE)).items[0]?.plan_digest).toBe(before);
    expect(retirementDigest(row("old", "2026-12-21T00:00:00Z"), ["jobs", "items"])).not.toBe(before);
    expect(retirementDigest(row("old"), ["jobs"])).not.toBe(before);
  });

  test("nothing is retiring when every registered game is still in the code", async () => {
    const h = harness({ rows: [row("live")] });
    expect((await listRetirements(tx, h.deps, PAGE)).items).toEqual([]);
  });
});

describe("submitRetire", () => {
  const digestOf = () => retirementDigest(row("old"), ["jobs", "items"]);

  test("a registered, retired game with the current digest is admitted as a game-less object action", async () => {
    const h = harness();
    const result = await asRequest(() =>
      submitRetire(tx, h.deps, "old", { plan_digest: digestOf(), idempotencyKey: undefined }),
    );
    expect(result.replayed).toBe(false);
    expect(result.job.id).toBe("retire-job");
  });

  test("an unregistered game is GAME_NOT_FOUND", async () => {
    const h = harness();
    await expect(
      asRequest(() => submitRetire(tx, h.deps, "nope", { plan_digest: "x", idempotencyKey: undefined })),
    ).rejects.toMatchObject({ code: "GAME_NOT_FOUND" });
  });

  test("a game still declared in code is GAME_NOT_RETIRED", async () => {
    const h = harness({ rows: [row("live")] });
    await expect(
      asRequest(() => submitRetire(tx, h.deps, "live", { plan_digest: "x", idempotencyKey: undefined })),
    ).rejects.toMatchObject({ code: "GAME_NOT_RETIRED" });
  });

  test("a game declared in code but never registered is GAME_NOT_RETIRED, not GAME_NOT_FOUND", async () => {
    const h = harness({ rows: [] });
    await expect(
      asRequest(() => submitRetire(tx, h.deps, "live", { plan_digest: "x", idempotencyKey: undefined })),
    ).rejects.toMatchObject({ code: "GAME_NOT_RETIRED" });
  });

  test("a retirement of the same game already running is GAME_RETIREMENT_RUNNING", async () => {
    const h = harness({ running: 1 });
    await expect(
      asRequest(() => submitRetire(tx, h.deps, "old", { plan_digest: digestOf(), idempotencyKey: undefined })),
    ).rejects.toMatchObject({ code: "GAME_RETIREMENT_RUNNING" });
  });

  test("a stale digest is GAME_RETIREMENT_STALE", async () => {
    const h = harness();
    await expect(
      asRequest(() => submitRetire(tx, h.deps, "old", { plan_digest: "stale", idempotencyKey: undefined })),
    ).rejects.toMatchObject({ code: "GAME_RETIREMENT_STALE" });
  });
});

describe("executeRetire", () => {
  const ctx = (log: string[]) => ({
    guard: async () => {},
    progress: async (n: number) => void log.push(`progress ${n}`),
  });
  const digest = retirementDigest(row("old"), ["jobs", "items"]);

  test("cancels the game's open Jobs first, then purges module by module in order, and reports the inventory", async () => {
    const h = harness();
    const result = await asRequest(() =>
      executeRetire(ctx(h.log) as never, h.deps, { game_id: "old", plan_digest: digest }),
    );
    // 各模块都清完之后才清扫证据前缀的孤儿，再做残留检查。
    expect(h.log).toEqual([
      "cancel j1",
      "purge jobs old",
      "progress 1",
      "purge items old",
      "progress 2",
      "sweep evidence/old/",
    ]);
    expect(result.modules.map((m) => m.module)).toEqual(["jobs", "items"]);
    expect(result.plan_digest).toBe(digest);
  });

  test("a residue after the purge fails the Job with the leftovers named", async () => {
    const h = harness({ residue: [{ table: "items.items", rows: 2 }] });
    await expect(
      asRequest(() => executeRetire(ctx(h.log) as never, h.deps, { game_id: "old", plan_digest: digest })),
    ).rejects.toMatchObject({
      code: "GAME_RETIRE_RESIDUE",
    });
  });

  test("a game that came back into the code, or a changed digest, purges nothing", async () => {
    const back = harness({ rows: [row("live")] });
    await expect(
      asRequest(() => executeRetire(ctx(back.log) as never, back.deps, { game_id: "live", plan_digest: "x" })),
    ).rejects.toMatchObject({
      code: "GAME_NOT_RETIRED",
    });
    const stale = harness();
    await expect(
      asRequest(() => executeRetire(ctx(stale.log) as never, stale.deps, { game_id: "old", plan_digest: "stale" })),
    ).rejects.toMatchObject({
      code: "GAME_RETIREMENT_STALE",
    });
    expect([...back.log, ...stale.log].filter((l) => l.startsWith("purge"))).toEqual([]);
  });
  test("a renewed registration between module purges stops all later deletion and evidence sweep", async () => {
    const h = harness();
    const progress = async () => h.stored.set("old", row("old", "2026-12-24T00:00:00Z"));
    await expect(
      asRequest(() =>
        executeRetire({ guard: async () => {}, progress } as never, h.deps, { game_id: "old", plan_digest: digest }),
      ),
    ).rejects.toMatchObject({ code: "GAME_RETIREMENT_STALE" });
    expect(h.log.filter((x) => x.startsWith("purge"))).toEqual(["purge jobs old"]);
    expect(h.log.some((x) => x.startsWith("sweep"))).toBe(false);
  });
});

describe("commitRetire", () => {
  const result = {
    plan_digest: retirementDigest(row("old"), ["items"]),
    modules: [{ module: "items", rows: 1, objects: 0, bytes: 0 }],
  };

  test("removes the registration and writes a platform GAME_RETIRED audit with the inventory", async () => {
    const h = harness();
    await commitRetire(tx, h.deps, "old", result);
    expect(h.stored.has("old")).toBe(false);
    expect(h.audits).toMatchObject([
      {
        object: { kind: "GAME", id: "old" },
        action: "GAME_RETIRED",
        after: { plan_digest: result.plan_digest, modules: result.modules },
      },
    ]);
  });

  test("a newer registration survives a stale completion", async () => {
    const h = harness({ rows: [row("old", "2026-12-24T00:00:00Z")] });
    await expect(commitRetire(tx, h.deps, "old", result)).rejects.toMatchObject({ code: "GAME_RETIREMENT_STALE" });
    expect(h.stored.has("old")).toBe(true);
    expect(h.audits).toEqual([]);
  });

  test("refuses when the game is back in the code or was never registered", async () => {
    await expect(commitRetire(tx, harness({ rows: [row("live")] }).deps, "live", result)).rejects.toMatchObject({
      code: "GAME_NOT_RETIRED",
    });
    await expect(commitRetire(tx, harness().deps, "nope", result)).rejects.toMatchObject({ code: "GAME_NOT_FOUND" });
  });
});
