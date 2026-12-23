// 游戏下线（ADR-0043 §8，G16、G17、`games.retire`）。计划读取时现算：逐模块清点，摘要只由游戏 id、最近登记时间和
// 参与清除的模块列表算出，定时回收改变件数不会让确认失效。确认提交平台 Job（对象动作，全局并发 1，自身不属于任何
// 游戏）；执行：先取消该游戏未结束的 Job 并等终态，再按 `after` 顺序逐模块在各自的事务里清除，做残留检查，最后在
// 成功事务里删登记并写平台审计 `GAME_RETIRED`。每一步可重复，中断后重跑接着清。
import { type Cost, type JobEngine, jobBody, type LeafContext, sumCosts } from "@erp4/jobs";
import {
  AppError,
  type Audit,
  type Database,
  type FrozenRegistry,
  type GameData,
  type GameDataInventory,
  type GameDataRegistry,
  type Page,
  type PageQuery,
  requireContext,
  type Tx,
  withContext,
} from "@erp4/platform";
import type { GameRetirementView, GameRetireResultValue } from "../contract/retirement.ts";
import { GAME_RETIRE_JOB_TYPE } from "../contract/retirement.ts";
import { digestOf } from "../domain/digest.ts";
import type { GameRegistrations, GameRow, ResidueScan } from "./game-ports.ts";
import { pageOfAll } from "./queries.ts";

export type RetireJobs = Pick<JobEngine, "admit" | "readJob" | "listJobs" | "cancel">;

export interface RetireDeps {
  readonly registry: Pick<FrozenRegistry, "game">;
  readonly database: Pick<Database, "transaction">;
  readonly games: GameRegistrations;
  readonly gameData: GameDataRegistry;
  readonly residue: ResidueScan;
  readonly jobs: RetireJobs;
  readonly audit: Audit;
  /** 等该游戏的 Job 进入终态时的间隔与上限（毫秒）；测试注入。 */
  readonly sleep: (ms: number) => Promise<void>;
  readonly poll_ms: number;
  readonly wait_ms: number;
}

/** 摘要只含游戏 id、最近登记时间和参与清除的模块列表（按清除顺序）。 */
export function retirementDigest(row: GameRow, owners: readonly string[]): string {
  return digestOf({ game_id: row.id, last_seen_at: row.last_seen_at.toISOString(), modules: owners });
}

const sumInventories = (list: readonly GameDataInventory[]): Cost | null => sumCosts(list.map((i) => i.cost));

/** 待下线的游戏：已登记而代码里不再声明。 */
const isRetired = (deps: Pick<RetireDeps, "registry">, row: GameRow) => deps.registry.game(row.id) === undefined;

async function planOf(tx: Tx, deps: RetireDeps, row: GameRow): Promise<GameRetirementView> {
  const ordered = deps.gameData.ordered();
  const inventories: GameDataInventory[] = [];
  for (const data of ordered) inventories.push(await data.inventory(tx, row.id));
  return {
    game_id: row.id,
    title: row.title,
    first_seen_at: row.first_seen_at.toISOString(),
    last_seen_at: row.last_seen_at.toISOString(),
    modules: ordered.map((data, i) => {
      const inventory = inventories[i] as GameDataInventory;
      return { module: data.owner, rows: inventory.rows, objects: inventory.objects, bytes: inventory.bytes };
    }),
    cost: sumInventories(inventories),
    plan_digest: retirementDigest(
      row,
      ordered.map((d) => d.owner),
    ),
  };
}

/** G16：待下线的游戏，按 id 排序，读取时现算。 */
export async function listRetirements(tx: Tx, deps: RetireDeps, query: PageQuery): Promise<Page<GameRetirementView>> {
  const rows = (await deps.games.list(tx)).filter((r) => isRetired(deps, r));
  const page = pageOfAll(rows, query);
  const items: GameRetirementView[] = [];
  for (const row of page.items) items.push(await planOf(tx, deps, row));
  return { ...page, items };
}

/** 对象动作的前置检查：登记、已下线、没有同一游戏的下线在执行、摘要未变。 */
async function precheck(tx: Tx, deps: RetireDeps, gameId: string, planDigest: string): Promise<GameRow> {
  // 代码里还声明着的游戏先拒绝：不论它是否已登记（ADR-0043 §8）。
  if (deps.registry.game(gameId) !== undefined) throw new AppError("GAME_NOT_RETIRED", { detail: gameId });
  const row = await deps.games.find(tx, gameId, "UPDATE");
  if (row === null) throw new AppError("GAME_NOT_FOUND", { detail: gameId });
  const running = await deps.jobs.listJobs(
    tx,
    {
      game_id: null,
      types: [GAME_RETIRE_JOB_TYPE],
      states: ["QUEUED", "RUNNING"],
      target_kind: "GAME",
      target_id: gameId,
      target_action: "retire",
    },
    [{ key: "created_at", desc: false }],
    { offset: 0, limit: 1 },
  );
  if (running.total > 0) throw new AppError("GAME_RETIREMENT_RUNNING", { detail: gameId });
  const owners = deps.gameData.ordered().map((d) => d.owner);
  if (retirementDigest(row, owners) !== planDigest) throw new AppError("GAME_RETIREMENT_STALE", { detail: gameId });
  return row;
}

/** G17：确认下线，提交 `games.retire`（Job 与审计不属于任何游戏）。 */
export async function submitRetire(
  tx: Tx,
  deps: RetireDeps,
  gameId: string,
  input: { readonly plan_digest: string; readonly idempotencyKey: string | undefined },
): Promise<{ readonly job: ReturnType<typeof jobBody>; readonly replayed: boolean }> {
  const context = requireContext();
  if (context.source === undefined) throw new Error("A write request runs without a source");
  const admitted = await deps.jobs.admit(tx, {
    game_id: null,
    type: GAME_RETIRE_JOB_TYPE,
    params: { game_id: gameId, plan_digest: input.plan_digest },
    source: context.source,
    request_id: context.request_id,
    target: { kind: "GAME", id: gameId, action: "retire" },
    via_object_action: true,
    precheck: (checkTx) => precheck(checkTx, deps, gameId, input.plan_digest).then(() => undefined),
    ...(input.idempotencyKey === undefined ? {} : { idempotency_key: input.idempotencyKey }),
  });
  const view = await deps.jobs.readJob(tx, admitted.job.id);
  if (view === undefined) throw new Error(`Job ${admitted.job.id} vanished right after admission`);
  return { job: jobBody(view), replayed: admitted.replayed };
}

export interface RetireParams {
  readonly game_id: string;
  readonly plan_digest: string;
}

/** 在执行租约保护下锁定同一次下线登记，供每段具有副作用的步骤调用。 */
async function lockRetirement(
  tx: Tx,
  deps: Pick<RetireDeps, "games" | "registry">,
  params: RetireParams,
  owners: readonly string[],
): Promise<GameRow> {
  const row = await deps.games.find(tx, params.game_id, "UPDATE");
  if (row === null) throw new AppError("GAME_NOT_FOUND", { detail: params.game_id });
  if (!isRetired(deps, row)) throw new AppError("GAME_NOT_RETIRED", { detail: params.game_id });
  if (retirementDigest(row, owners) !== params.plan_digest)
    throw new AppError("GAME_RETIREMENT_STALE", { detail: params.game_id });
  return row;
}

/** 取消该游戏全部未结束的 Job 并等它们进入终态（DBOS 删除工作流记录时不看状态）。 */
async function cancelGameJobs(
  ctx: Pick<LeafContext<RetireParams>, "guard">,
  deps: RetireDeps,
  params: RetireParams,
  owners: readonly string[],
): Promise<void> {
  const gameId = params.game_id;
  const deadline = Date.now() + deps.wait_ms;
  for (;;) {
    const done = await deps.database.transaction(async (tx) => {
      await ctx.guard(tx);
      await lockRetirement(tx, deps, params, owners);
      const open = await deps.jobs.listJobs(
        tx,
        { game_id: gameId, states: ["QUEUED", "RUNNING"], root_only: true },
        [{ key: "created_at", desc: false }],
        { offset: 0, limit: 100 },
      );
      for (const job of open.items) {
        try {
          await withContext({ game_id: gameId }, () => deps.jobs.cancel(job.id));
        } catch (error) {
          if (!(error instanceof AppError && error.code === "JOB_NOT_CANCELABLE")) throw error;
        }
      }
      return open.items.length === 0;
    });
    if (done) return;
    if (Date.now() > deadline) throw new Error(`Jobs of game ${gameId} did not reach a final state in time`);
    await deps.sleep(deps.poll_ms);
  }
}

/**
 * 逐模块清除之后的残留检查：带 `game_id` 的表与证据前缀。images 与 audio 共用证据前缀，各自只删行里记着的键；
 * 行全部删除后，前缀下剩下的只能是没有行记录的孤儿（写了对象、登记前中断），先清掉再检查，否则重试也过不去。
 */
async function requireNoResidue(
  ctx: Pick<LeafContext<RetireParams>, "guard">,
  deps: RetireDeps,
  params: RetireParams,
  owners: readonly string[],
): Promise<void> {
  const gameId = params.game_id;
  // 清扫是对象存储副作用，持有行锁和执行租约直至完成，取消与重新登记须等本段退出。
  const { rows, objects } = await deps.database.transaction(async (tx) => {
    await ctx.guard(tx);
    await lockRetirement(tx, deps, params, owners);
    await deps.residue.sweep(`evidence/${gameId}/`);
    return { rows: await deps.residue.rows(tx, gameId), objects: await deps.residue.objects(`evidence/${gameId}/`) };
  });
  if (rows.length === 0 && objects.length === 0) return;
  const parts = [
    ...rows.map((r) => `${r.table} ${r.rows} 行`),
    ...(objects.length === 0 ? [] : [`对象前缀 evidence/${gameId}/ 剩 ${objects.length} 个`]),
  ];
  throw new AppError("GAME_RETIRE_RESIDUE", { detail: parts.join("；") });
}

const toModule = (owner: string, i: GameDataInventory) => ({
  module: owner,
  rows: i.rows,
  objects: i.objects,
  bytes: i.bytes,
});

/** `games.retire` 的执行体（事务外分步，可续跑）。 */
export async function executeRetire(
  ctx: Pick<LeafContext<RetireParams>, "guard" | "progress">,
  deps: RetireDeps,
  params: RetireParams,
): Promise<GameRetireResultValue> {
  const gameId = params.game_id;
  const ordered = deps.gameData.ordered();
  const owners = ordered.map((d) => d.owner);
  const inventory = await deps.database.transaction(async (tx) => {
    await ctx.guard(tx);
    await lockRetirement(tx, deps, params, owners);
    const taken: { data: GameData; inventory: GameDataInventory }[] = [];
    for (const data of ordered) taken.push({ data, inventory: await data.inventory(tx, gameId) });
    return taken;
  });
  await cancelGameJobs(ctx, deps, params, owners);
  let done = 0;
  for (const { data } of inventory) {
    await deps.database.transaction(async (tx) => {
      await ctx.guard(tx);
      await lockRetirement(tx, deps, params, owners);
      await data.purge(tx, gameId);
    });
    await ctx.progress(++done, inventory.length);
  }
  await requireNoResidue(ctx, deps, params, owners);
  return { plan_digest: params.plan_digest, modules: inventory.map((i) => toModule(i.data.owner, i.inventory)) };
}

/** 成功事务：删登记，写一条不属于任何游戏的审计 `GAME_RETIRED`（带清单与摘要，永久保留）。 */
export async function commitRetire(
  tx: Tx,
  deps: Pick<RetireDeps, "games" | "audit" | "registry">,
  gameId: string,
  result: GameRetireResultValue,
): Promise<void> {
  const row = await lockRetirement(
    tx,
    deps,
    { game_id: gameId, plan_digest: result.plan_digest },
    result.modules.map((d) => d.module),
  );
  await deps.games.remove(tx, gameId);
  // Job 自身不属于任何游戏，上下文里没有 game_id：记录是平台级的。
  await deps.audit.record(tx, {
    object: { kind: "GAME", id: gameId, name: row.title },
    action: "GAME_RETIRED",
    before: { first_seen_at: row.first_seen_at.toISOString(), last_seen_at: row.last_seen_at.toISOString() },
    after: { plan_digest: result.plan_digest, modules: result.modules },
  });
}
