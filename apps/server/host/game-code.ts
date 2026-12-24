// 游戏包版本只覆盖执行代码与数据。复用平台的稳定路径顺序与符号链接检查。
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AnyJobType } from "@erp4/jobs";
import { sourceDigests } from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";

export const GAMES_DIR = fileURLToPath(new URL("../../../games/", import.meta.url));

export function gameCodeVersion(dir: string) {
  const entry = join(dir, "module.ts");
  if (!lstatSync(entry).isFile()) throw Error("Game entry must be a regular file");
  const sources = Object.entries(sourceDigests(dir, ["src/server", "src/shared"])).filter(
    ([path]) => !/(?:\.tsbuildinfo|\.md|\.test\.ts|\.spec\.ts|\/tsconfig\.json)$/.test(path),
  );
  return createHash("sha256")
    .update(JSON.stringify([createHash("sha256").update(readFileSync(entry)).digest("hex"), sources]))
    .digest("hex");
}

export function packageVersion(id: string) {
  return gameCodeVersion(join(GAMES_DIR, id));
}

export function versionedGameJobs(
  games: readonly GameDeclaration[],
  jobs: readonly AnyJobType[],
  version: (id: string) => string = packageVersion,
): AnyJobType[] {
  const versions = new Map<string, string>();
  for (const game of games) {
    if (!game.jobs.length) continue;
    const digest = version(game.id);
    if (!digest) throw Error("Empty game code version: " + game.id);
    for (const job of game.jobs) versions.set(job.type, digest);
  }
  return jobs.map((job) => {
    const digest = versions.get(job.type);
    if (!digest) throw Error("Missing game code version: " + job.type);
    // 专用建模器还需保留配方、镜像与源码版本。
    return { ...job, codeVersion: JSON.stringify([digest, job.codeVersion ?? null]) };
  });
}
