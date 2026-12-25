import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { runLab } from "./run.ts";

const { values } = parseArgs({
  options: {
    plan: { type: "string" },
    python: { type: "string" },
    "perfect-pixel-root": { type: "string" },
    help: { type: "boolean" },
  },
});
if (values.help) {
  console.log(`画作实验室（离线）
node games/pixel-bus/labs/artwork/cli.ts --plan <plan.json> [--perfect-pixel-root <固定版源码目录>] [--python <解释器>]
来源支持本地文件（模型或 Skill 的输出）、标准像素矩阵（grid）与程序 Q 版。规整器支持 native、pixel_art、illustration、erp4、perfect_pixel。
输出固定为 var/scratch/games/pixel-bus/artwork-lab/<run_id>/，已有实验拒绝覆盖。
本工具不调用付费模型、不自动下载依赖、不自动入库。候选仍须经 ERP4 人工审核。`);
} else {
  if (!values.plan) throw Error("缺少 --plan，用 --help 查看用法");
  const result = await runLab(values.plan, {
    repository: fileURLToPath(new URL("../../../../", import.meta.url)),
    ...(values.python ? { python: values.python } : {}),
    ...(values["perfect-pixel-root"] ? { perfectPixelRoot: values["perfect-pixel-root"] } : {}),
  });
  console.log(result.directory);
  const failed = result.manifest.samples.some((s) => s.error || s.results.some((r) => r.status === "FAILED"));
  if (failed) process.exitCode = 1;
}
