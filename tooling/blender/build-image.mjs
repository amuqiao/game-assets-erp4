// 从 seal.mjs 产出的归档目录构建建模镜像，写入来源标签并输出完整镜像 ID。
// 标签由宿主侧的配置检查和任务受理读取，用来核对镜像封存的源码与游戏声明一致。
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [archive, ...rest] = process.argv.slice(2);
if (!archive || rest.length) throw new Error("Usage: node tooling/blender/build-image.mjs <sealed-directory>");
const manifest = JSON.parse(readFileSync(`${archive}/manifest.json`, "utf8"));
const spec = JSON.parse(readFileSync(`${archive}/package/builder.json`, "utf8"));
if (!/^[a-f0-9]{64}$/.test(manifest.source_sha256)) throw new Error("Invalid source_sha256 in manifest");
if (!manifest.entries.some(([name]) => name === "builder.json")) throw new Error("Manifest does not list builder.json");
const builder = `${spec.game_id}/${spec.builder_id}@${spec.version}`;
const scratch = mkdtempSync(join(tmpdir(), "erp4-build-image-"));
try {
  const iidfile = join(scratch, "image.id");
  execFileSync(
    "docker",
    [
      "build",
      "--network=none",
      "--pull=false",
      "--label",
      `erp4.builder=${builder}`,
      "--label",
      `erp4.source_sha256=${manifest.source_sha256}`,
      "--iidfile",
      iidfile,
      archive,
    ],
    { stdio: ["ignore", process.stderr, process.stderr] },
  );
  const id = readFileSync(iidfile, "utf8").trim();
  if (!/^sha256:[a-f0-9]{64}$/.test(id)) throw new Error("Docker did not report a full image ID");
  console.log(id);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
