// 游戏数据升级的提交规则（ADR-0043 §8）：首次提交、成功后不再提交、同摘要的失败不重提、摘要变了重提、有待确认的
// 产品计划时不提交、严格串行。台账与 Job 引擎用内存替身，规则本身是被测对象。
import type { Tx } from "@erp4/platform";
import type { GameDeclaration, UpgradeDeclaration } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import type { UpgradeLedger, UpgradeRow } from "../../application/game-ports.ts";
import {
  commitUpgrade,
  executeUpgrade,
  submitUpgrades,
  type UpgradeDeps,
  type UpgradeParams,
  upgradeDigest,
} from "../../application/upgrades.ts";

const tx = {} as Tx;
const NOW = new Date("2026-12-23T00:00:00Z");

type JobState = "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELED";

function upgrade(id: string, revision = 1): UpgradeDeclaration {
  // 各修订保留相同的 run 源码，引用实现变化由显式修订标识。
  return { id, revision, title: `升级 ${id}`, run: async () => {} };
}

function harness(upgrades: UpgradeDeclaration[], options: { plan?: number } = {}) {
  const rows = new Map<string, UpgradeRow>();
  const jobs = new Map<string, { state: JobState }>();
  const keys = new Map<string, string>();
  const admitted: { key: string; params: UpgradeParams; source: string }[] = [];
  let sequence = 0;
  const game = { id: "g", title: "G", upgrades } as unknown as GameDeclaration;
  const ledger: UpgradeLedger = {
    lock: async () => {},
    list: async () => [...rows.values()],
    put: async (_tx, row) => void rows.set(row.upgrade_id, { ...row, succeeded_at: null }),
    markSucceeded: async (_tx, _game, id, jobId, now) => {
      const row = rows.get(id);
      if (row?.job_id !== jobId) return false;
      rows.set(id, { ...row, succeeded_at: now });
      return true;
    },
  };
  const deps: UpgradeDeps = {
    registry: {
      games: [game],
      game: (id: string) => (id === "g" ? game : undefined),
    } as unknown as UpgradeDeps["registry"],
    ledger,
    registrations: {
      readPlan: async () => ({ entries: Array.from({ length: options.plan ?? 0 }) }),
    } as unknown as UpgradeDeps["registrations"],
    jobs: {
      admit: async (_tx: Tx, input: { idempotency_key: string; params: UpgradeParams; source: string }) => {
        const known = keys.get(input.idempotency_key);
        if (known !== undefined) return { replayed: true, job: { id: known } };
        const id = `job-${++sequence}`;
        keys.set(input.idempotency_key, id);
        jobs.set(id, { state: "QUEUED" });
        admitted.push({ key: input.idempotency_key, params: input.params, source: input.source });
        return { replayed: false, job: { id } };
      },
      readJob: async (_tx: Tx, id: string) => jobs.get(id),
    } as unknown as UpgradeDeps["jobs"],
    contracts: { get: (name: string) => ({ name, create: (gameId: string) => ({ contract: name, gameId }) }) },
    now: () => NOW,
  };
  return { deps, rows, jobs, admitted, game };
}

test("a revision identifies changes in referenced helpers even when run source is identical", () => {
  const make = (revision: number) => ({ id: "repair", title: "修正", revision, run: async () => {} });
  expect(make(1).run.toString()).toBe(make(2).run.toString());
  expect(upgradeDigest(make(1))).not.toBe(upgradeDigest(make(2)));
});

describe("submitUpgrades", () => {
  test("submits the first upgrade of a game, keyed by the game, the id and the digest, from STARTUP", async () => {
    const h = harness([upgrade("a"), upgrade("b")]);
    expect(await submitUpgrades(tx, h.deps)).toEqual(["g/a"]);
    expect(h.admitted).toHaveLength(1);
    const digest = upgradeDigest(h.game.upgrades?.[0] as UpgradeDeclaration);
    expect(h.admitted[0]).toMatchObject({ key: `upgrade:g:a:${digest}`, source: "STARTUP" });
    expect(h.admitted[0]?.params).toEqual({ upgrade_id: "a", digest });
  });

  test("does not submit the next one while the first is still running (strictly serial)", async () => {
    const h = harness([upgrade("a"), upgrade("b")]);
    await submitUpgrades(tx, h.deps);
    h.jobs.set("job-1", { state: "RUNNING" });
    expect(await submitUpgrades(tx, h.deps)).toEqual([]);
    expect(h.admitted).toHaveLength(1);
  });

  test("a game without upgrades submits nothing", async () => {
    expect(await submitUpgrades(tx, harness([]).deps)).toEqual([]);
  });

  test("does not resubmit after success; the next upgrade is submitted by the success transaction, once", async () => {
    const h = harness([upgrade("a"), upgrade("b")]);
    await submitUpgrades(tx, h.deps);
    await commitUpgrade(tx, h.deps, "g", h.admitted[0]?.params as UpgradeParams, "job-1");
    expect(h.admitted.map((a) => a.params.upgrade_id)).toEqual(["a", "b"]);
    // 重启 api：a 已成功，b 在执行，什么都不提交。
    expect(await submitUpgrades(tx, h.deps)).toEqual([]);
    await commitUpgrade(tx, h.deps, "g", h.admitted[1]?.params as UpgradeParams, "job-2");
    expect(await submitUpgrades(tx, h.deps)).toEqual([]);
    expect(h.admitted).toHaveLength(2);
  });

  test("increasing revision after success does not repeat a completed upgrade id", async () => {
    const h = harness([upgrade("a")]);
    await submitUpgrades(tx, h.deps);
    await commitUpgrade(tx, h.deps, "g", h.admitted[0]?.params as UpgradeParams, "job-1");
    (h.game as unknown as { upgrades: UpgradeDeclaration[] }).upgrades = [upgrade("a", 2)];
    expect(await submitUpgrades(tx, h.deps)).toEqual([]);
    expect(h.admitted).toHaveLength(1);
  });

  test("a failed upgrade with the same digest is not resubmitted; the user retries it from the Job", async () => {
    const h = harness([upgrade("a")]);
    await submitUpgrades(tx, h.deps);
    h.jobs.set("job-1", { state: "FAILED" });
    expect(await submitUpgrades(tx, h.deps)).toEqual([]);
    expect(h.admitted).toHaveLength(1);
  });

  test("a failed upgrade whose revision changed (new digest) is submitted again under a new key", async () => {
    const h = harness([upgrade("a")]);
    await submitUpgrades(tx, h.deps);
    h.jobs.set("job-1", { state: "FAILED" });
    (h.game as unknown as { upgrades: UpgradeDeclaration[] }).upgrades = [upgrade("a", 2)];
    expect(await submitUpgrades(tx, h.deps)).toEqual(["g/a"]);
    expect(h.admitted).toHaveLength(2);
    expect(h.admitted[1]?.key).not.toBe(h.admitted[0]?.key);
    expect(h.rows.get("a")?.job_id).toBe("job-2");
  });

  test("a changed digest while the first Job still runs waits for it", async () => {
    const h = harness([upgrade("a")]);
    await submitUpgrades(tx, h.deps);
    (h.game as unknown as { upgrades: UpgradeDeclaration[] }).upgrades = [upgrade("a", 2)];
    expect(await submitUpgrades(tx, h.deps)).toEqual([]);
  });

  test("submits nothing while the game has a product plan waiting for confirmation", async () => {
    const h = harness([upgrade("a")], { plan: 1 });
    expect(await submitUpgrades(tx, h.deps)).toEqual([]);
    expect(h.admitted).toEqual([]);
  });
});

describe("commitUpgrade and executeUpgrade", () => {
  test("a success of a Job the ledger no longer holds is refused", async () => {
    const h = harness([upgrade("a")]);
    await submitUpgrades(tx, h.deps);
    await expect(commitUpgrade(tx, h.deps, "g", { upgrade_id: "a", digest: "x" }, "other-job")).rejects.toMatchObject({
      code: "GAME_UPGRADE_CHANGED",
    });
  });

  test("runs the declared upgrade; a digest that no longer matches the code fails with GAME_UPGRADE_CHANGED", async () => {
    let ran = 0;
    const seen: unknown[] = [];
    const declared: UpgradeDeclaration = {
      id: "a",
      revision: 1,
      title: "升级 a",
      run: async (ctx) => {
        ran++;
        seen.push(ctx);
      },
    };
    const h = harness([declared]);
    const params = { upgrade_id: "a", digest: upgradeDigest(declared) };
    await expect(executeUpgrade({ game_id: "g" }, h.deps, params)).resolves.toEqual({ upgrade_id: "a" });
    expect(ran).toBe(1);
    // run 拿到的是按游戏创建的模块合同，不是连接。
    expect(seen[0]).toMatchObject({
      game_id: "g",
      albums: { contract: "albums", gameId: "g" },
      items: { contract: "items", gameId: "g" },
    });
    await expect(executeUpgrade({ game_id: "g" }, h.deps, { ...params, digest: "stale" })).rejects.toMatchObject({
      code: "GAME_UPGRADE_CHANGED",
    });
    expect(ran).toBe(1);
  });

  test("an upgrade Job without a game is a bug and fails fast", async () => {
    const h = harness([upgrade("a")]);
    await expect(executeUpgrade({ game_id: null }, h.deps, { upgrade_id: "a", digest: "x" })).rejects.toThrow(
      "without a game",
    );
  });
});
