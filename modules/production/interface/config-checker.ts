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

/** 成套制作按封存源码查镜像，单件烘焙及普通建模分别使用原有执行器。 */
function uses(game: GameDeclaration): { blender: Use[]; bake: Use[]; series: Use[] } {
  const found = { blender: [] as Use[], bake: [] as Use[], series: [] as Use[] };
  for (const job of game.jobs) {
    const builder = "model_builder" in job ? (job.model_builder as ModelBuilderDeclaration | undefined) : undefined;
    if (builder === undefined) continue;
    found[builder.series !== undefined ? "series" : builder.bake ? "bake" : "blender"].push({
      game: game.id,
      job: job.type,
      builder,
    });
  }
  return found;
}

export function builderImageChecker(deps: {
  readonly registry: Pick<FrozenRegistry, "games">;
  readonly blender: BlenderExecutor | undefined;
  readonly bake: BlenderExecutor | undefined;
  readonly builders?: ReadonlyMap<string, BlenderExecutor> | undefined;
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
      const series = new Map(
        all
          .flatMap((u) => u.series)
          .filter((u) => u.game === gameId)
          .map((u) => [u.builder.source_sha256, u]),
      );
      for (const [source, use] of series) {
        const executor = deps.builders?.get(source);
        const object = { kind: "JOB_TYPE", id: use.job, name: use.job } as const;
        if (!executor) {
          issues.push({
            title: "未配置成套制作镜像",
            detail: `请在 production.builder_images 中为封存源码 ${source} 配置完整镜像 ID`,
            object,
          });
          continue;
        }
        const problem = imageProblem(executor.imageId, source, await executor.inspect(executor.imageId));
        if (problem) issues.push({ title: problem.title, detail: problem.detail, object });
      }
      return issues;
    },
  };
}
