// 建模镜像配置检查（Y2；ADR-0046）：游戏声明的建模源码摘要必须与已配置镜像的标签一致。
// 只在读取配置问题时检查，启动与就绪不探测 Docker，也不阻止启动。
import type { ConfigChecker, ConfigIssue, FrozenRegistry } from "@erp4/platform";
import type { GameDeclaration, ModelBuilderDeclaration } from "@erp4/sdk";
import type { BlenderExecutor } from "../application/ports.ts";
import { imageProblem } from "../domain/image-labels.ts";

interface Use {
  readonly game: string;
  readonly job: string;
  readonly builder: ModelBuilderDeclaration;
}

/** 游戏的建模声明：有 bake 的用 bake 镜像，其余用 blender 镜像（与 game-jobs 的选择一致）。 */
function uses(game: GameDeclaration): { blender: Use[]; bake: Use[] } {
  const found = { blender: [] as Use[], bake: [] as Use[] };
  for (const job of game.jobs) {
    const builder = "model_builder" in job ? (job.model_builder as ModelBuilderDeclaration | undefined) : undefined;
    if (builder === undefined) continue;
    found[builder.bake ? "bake" : "blender"].push({ game: game.id, job: job.type, builder });
  }
  return found;
}

export function builderImageChecker(deps: {
  readonly registry: Pick<FrozenRegistry, "games">;
  readonly blender: BlenderExecutor | undefined;
  readonly bake: BlenderExecutor | undefined;
}): ConfigChecker {
  return {
    code: "PRODUCTION_BUILDER_IMAGE_INVALID",
    async check(_tx, gameId) {
      const all = deps.registry.games.map(uses);
      const issues: ConfigIssue[] = [];
      for (const slot of ["blender", "bake"] as const) {
        const executor = deps[slot];
        if (executor === undefined) continue;
        const mine = all.flatMap((u) => u[slot]).filter((u) => u.game === gameId);
        if (mine.length === 0) continue;
        const object = { kind: "JOB_TYPE", id: mine[0]?.job ?? "", name: mine[0]?.job ?? "" } as const;
        const sources = new Set(all.flatMap((u) => u[slot]).map((u) => u.builder.source_sha256));
        if (sources.size > 1) {
          issues.push({
            title: "同一个建模镜像对应了多个不同的源码摘要",
            detail: `镜像 ${executor.imageId} 只能封存一份建模源码，当前声明了 ${[...sources].join("、")}，请为每份源码配置各自的镜像`,
            object,
          });
          continue;
        }
        const expected = mine[0]?.builder.source_sha256 ?? "";
        const problem = imageProblem(executor.imageId, expected, await executor.inspect(executor.imageId));
        if (problem) issues.push({ title: problem.title, detail: problem.detail, object });
      }
      return issues;
    },
  };
}
