// `pnpm studios:build [构建参数...]`（ADR-0027 §2「本机工作台与种子」、ADR-0036 游戏工作台）：按 host 的 `GAMES` 声明逐个
// 调用 `games/<游戏>/studios/<id>/build.mjs`，输出到 `apps/web/studios/<游戏 id>/<id>/`，生成清单
// `apps/web/studios/index.json`（游戏 → 工作台与页面），并删除声明之外的目录。开发服务只读这份清单，不扫描目录。
// 额外参数原样交给每个构建脚本（如乘客工作台的 `--bodies`）。整个 `apps/web/studios/` 不入库、不进发布包。
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { GAMES } from "@erp4/server/host";

// 只借 host 登记的游戏声明的类型（tooling 不直接依赖 SDK）。
type GameDeclaration = (typeof GAMES)[number];
export type StudioDeclaration = NonNullable<GameDeclaration["studios"]>[number];

export const STUDIOS_INDEX = "index.json";

export interface StudioPlan {
  readonly gameId: string;
  readonly studio: StudioDeclaration;
  /** `games/<游戏>/studios/<id>/build.mjs` */
  readonly script: string;
  /** `apps/web/studios/<游戏 id>/<id>/` */
  readonly output: string;
}

/** The studios every game declares, with where each builds from and to. */
export function studioPlans(games: readonly GameDeclaration[], root: string): StudioPlan[] {
  return games.flatMap((game) =>
    (game.studios ?? []).map((studio) => ({
      gameId: game.id,
      studio,
      script: join(root, "games", game.id, "studios", studio.id, "build.mjs"),
      output: join(root, "apps/web/studios", game.id, studio.id),
    })),
  );
}

/** The manifest the dev server reads: game id → its studios and pages. */
export function studiosIndex(plans: readonly StudioPlan[]): Record<string, StudioDeclaration[]> {
  const index: Record<string, StudioDeclaration[]> = {};
  for (const { gameId, studio } of plans) index[gameId] = [...(index[gameId] ?? []), studio];
  return index;
}

/** Removes everything under `dir` that no plan builds into (the manifest itself is rewritten by the caller). */
export function pruneStudios(dir: string, plans: readonly StudioPlan[]): string[] {
  if (!existsSync(dir)) return [];
  const wanted = new Map<string, Set<string>>();
  for (const { gameId, studio } of plans) wanted.set(gameId, (wanted.get(gameId) ?? new Set()).add(studio.id));
  const removed: string[] = [];
  const drop = (path: string, shown: string) => {
    rmSync(path, { recursive: true, force: true });
    removed.push(shown);
  };
  for (const game of readdirSync(dir)) {
    const gameDir = join(dir, game);
    const ids = wanted.get(game);
    if (ids === undefined) {
      drop(gameDir, game);
      continue;
    }
    for (const id of readdirSync(gameDir)) if (!ids.has(id)) drop(join(gameDir, id), `${game}/${id}`);
  }
  return removed;
}

/** Builds every declared studio; the manifest is written only after all of them succeed. */
export function buildStudios(
  games: readonly GameDeclaration[],
  root: string,
  args: readonly string[],
  run: (plan: StudioPlan, args: readonly string[]) => void,
): StudioPlan[] {
  const dir = join(root, "apps/web/studios");
  const plans = studioPlans(games, root);
  const targets = args.filter((a) => a.startsWith("--studio="));
  if (targets.length > 1) throw Error("specify one --studio=<game>/<id>");
  const target = targets[0]?.slice("--studio=".length);
  const selected = target === undefined ? plans : plans.filter((p) => `${p.gameId}/${p.studio.id}` === target);
  if (target !== undefined && !selected.length) throw Error(`unknown studio: ${target}`);
  for (const plan of selected)
    if (!existsSync(plan.script)) throw new Error(`${plan.gameId}/${plan.studio.id}: missing ${plan.script}`);
  mkdirSync(dir, { recursive: true });
  if (target === undefined) {
    rmSync(join(dir, STUDIOS_INDEX), { force: true });
    for (const path of pruneStudios(dir, plans)) console.log(`removed undeclared studio output: ${path}`);
  }
  for (const plan of selected) {
    console.log(`studio ${plan.gameId}/${plan.studio.id}`);
    run(
      plan,
      args.filter((a) => !a.startsWith("--studio=")),
    );
    if (!existsSync(join(plan.output, "index.html")))
      throw new Error(`${plan.gameId}/${plan.studio.id}: the build wrote no index.html to ${plan.output}`);
  }
  // 单独构建时不重跑其他工作台，也不把未构建的页面写成可点击的入口。
  const ready = plans.filter(
    (p) =>
      selected.includes(p) ||
      ["index", ...p.studio.pages.map((page) => page.id)].every((id) => existsSync(join(p.output, `${id}.html`))),
  );
  writeFileSync(join(dir, STUDIOS_INDEX), `${JSON.stringify(studiosIndex(ready), null, 2)}\n`);
  return selected;
}

function runScript(plan: StudioPlan, args: readonly string[]): void {
  const result = spawnSync(process.execPath, [plan.script, ...args], { stdio: "inherit" });
  if (result.status !== 0)
    throw new Error(`${plan.gameId}/${plan.studio.id}: build.mjs failed (${result.status ?? result.signal})`);
}

if (import.meta.main) {
  const { GAMES } = await import("@erp4/server/host");
  const root = fileURLToPath(new URL("../", import.meta.url));
  const plans = buildStudios(GAMES, root, process.argv.slice(2), runScript);
  console.log(`studios:build ${plans.length} studio(s) -> apps/web/studios/${STUDIOS_INDEX}`);
}
