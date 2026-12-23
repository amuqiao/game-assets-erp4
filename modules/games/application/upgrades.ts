// 游戏数据升级（ADR-0043 §8，`games.upgrade`）：游戏在声明里写 `upgrades`，平台以 Job 执行一次并记台账
// `games.upgrades`。api 启动时对每个游戏按声明顺序找出第一个未成功的升级：台账没有它，或它已失败而摘要变了（代码已
// 修），提交 Job；摘要没变的失败等用户在 Job 详情里重试；该游戏还有待确认的产品计划时不提交。一个升级成功后才提交
// 下一个：成功事务里接着提交。`run(ctx)` 只拿模块合同，不拿连接。
import type { JobEngine, LeafContext } from "@erp4/jobs";
import {
  AppError,
  type FrozenRegistry,
  newId,
  type RequestSource,
  type Tx,
  type UpgradeContracts,
} from "@erp4/platform";
import type { AlbumsUpgrade, GameDeclaration, ItemsUpgrade, UpgradeContext, UpgradeDeclaration } from "@erp4/sdk";
import { GAME_UPGRADE_JOB_TYPE } from "../contract/retirement.ts";
import { digestOf } from "../domain/digest.ts";
import type { UpgradeLedger } from "./game-ports.ts";
import type { ProductRegistrations } from "./ports.ts";

export interface UpgradeDeps {
  readonly registry: Pick<FrozenRegistry, "games" | "game">;
  readonly ledger: UpgradeLedger;
  readonly registrations: Pick<ProductRegistrations, "readPlan">;
  readonly jobs: Pick<JobEngine, "admit" | "readJob">;
  readonly contracts: UpgradeContracts;
  readonly now: () => Date;
}

export interface UpgradeParams {
  readonly upgrade_id: string;
  readonly digest: string;
}

/** 升级的摘要：id、title 与 `run` 的源码；代码修了，摘要就变。 */
export const upgradeDigest = (upgrade: UpgradeDeclaration): string =>
  digestOf({ id: upgrade.id, title: upgrade.title, run: upgrade.run.toString() });

const idempotencyKeyOf = (gameId: string, upgrade: UpgradeDeclaration, digest: string) =>
  `upgrade:${gameId}:${upgrade.id}:${digest}`;

/**
 * 一个游戏下一步要提交的升级：第一个未成功的；null 表示没有要提交的（都成功了、在执行、等用户重试，或有待确认的
 * 产品计划）。
 */
async function nextUpgrade(tx: Tx, deps: UpgradeDeps, game: GameDeclaration): Promise<UpgradeDeclaration | null> {
  const declared = game.upgrades ?? [];
  if (declared.length === 0) return null;
  const rows = new Map((await deps.ledger.list(tx, game.id)).map((r) => [r.upgrade_id, r]));
  for (const upgrade of declared) {
    const row = rows.get(upgrade.id);
    if (row?.succeeded_at !== undefined && row.succeeded_at !== null) continue;
    const plan = await deps.registrations.readPlan(tx, game.id);
    if ((plan?.entries.length ?? 0) > 0) return null;
    if (row === undefined) return upgrade;
    const job = await deps.jobs.readJob(tx, row.job_id);
    const ended = job !== undefined && (job.state === "FAILED" || job.state === "CANCELED");
    // 在执行：等它；失败而摘要变了：代码已修，重新提交；摘要没变：等用户重试。
    return ended && row.digest !== upgradeDigest(upgrade) ? upgrade : null;
  }
  return null;
}

async function submit(
  tx: Tx,
  deps: UpgradeDeps,
  game: GameDeclaration,
  upgrade: UpgradeDeclaration,
  source: RequestSource,
) {
  const digest = upgradeDigest(upgrade);
  const admitted = await deps.jobs.admit(tx, {
    game_id: game.id,
    type: GAME_UPGRADE_JOB_TYPE,
    params: { upgrade_id: upgrade.id, digest } satisfies UpgradeParams,
    source,
    request_id: newId(),
    target: { kind: "GAME", id: game.id, action: "upgrade" },
    via_object_action: true,
    idempotency_key: idempotencyKeyOf(game.id, upgrade, digest),
  });
  if (!admitted.replayed)
    await deps.ledger.put(tx, {
      game_id: game.id,
      upgrade_id: upgrade.id,
      digest,
      job_id: admitted.job.id,
      submitted_at: deps.now(),
    });
}

async function submitNext(tx: Tx, deps: UpgradeDeps, game: GameDeclaration): Promise<string | null> {
  await deps.ledger.lock(tx, game.id);
  const upgrade = await nextUpgrade(tx, deps, game);
  if (upgrade === null) return null;
  await submit(tx, deps, game, upgrade, "STARTUP");
  return `${game.id}/${upgrade.id}`;
}

/** api 启动：每个游戏提交它的下一个升级；返回提交了哪些（`<游戏>/<升级>`）。 */
export async function submitUpgrades(tx: Tx, deps: UpgradeDeps): Promise<string[]> {
  const submitted: string[] = [];
  for (const game of deps.registry.games) {
    const next = await submitNext(tx, deps, game);
    if (next !== null) submitted.push(next);
  }
  return submitted;
}

function contextOf(deps: Pick<UpgradeDeps, "contracts">, gameId: string): UpgradeContext {
  const contract = <T>(name: string): T => {
    const found = deps.contracts.get(name);
    if (found === undefined) throw new Error(`Upgrade contract ${name} is not registered by any module`);
    return found.create(gameId) as T;
  };
  return { game_id: gameId, albums: contract<AlbumsUpgrade>("albums"), items: contract<ItemsUpgrade>("items") };
}

function declared(deps: Pick<UpgradeDeps, "registry">, gameId: string, params: UpgradeParams): UpgradeDeclaration {
  const upgrade = deps.registry.game(gameId)?.upgrades?.find((u) => u.id === params.upgrade_id);
  if (upgrade === undefined || upgradeDigest(upgrade) !== params.digest)
    throw new AppError("GAME_UPGRADE_CHANGED", { detail: `${gameId}/${params.upgrade_id}` });
  return upgrade;
}

/** `games.upgrade` 的执行体：升级的 `run`，只拿模块合同。 */
export async function executeUpgrade(
  ctx: Pick<LeafContext<UpgradeParams>, "game_id">,
  deps: Pick<UpgradeDeps, "registry" | "contracts">,
  params: UpgradeParams,
): Promise<{ upgrade_id: string }> {
  if (ctx.game_id === null) throw new Error("A games.upgrade Job was admitted without a game");
  const upgrade = declared(deps, ctx.game_id, params);
  await upgrade.run(contextOf(deps, ctx.game_id));
  return { upgrade_id: upgrade.id };
}

/** 成功事务：登记台账，再提交这个游戏的下一个升级。 */
export async function commitUpgrade(
  tx: Tx,
  deps: UpgradeDeps,
  gameId: string,
  params: UpgradeParams,
  jobId: string,
): Promise<void> {
  await deps.ledger.lock(tx, gameId);
  if (!(await deps.ledger.markSucceeded(tx, gameId, params.upgrade_id, jobId, deps.now())))
    throw new AppError("GAME_UPGRADE_CHANGED", { detail: `${gameId}/${params.upgrade_id}` });
  const game = deps.registry.game(gameId);
  if (game !== undefined) await submitNext(tx, deps, game);
}
